// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC1155} from "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import {IERC1155MetadataURI} from "@openzeppelin/contracts/token/ERC1155/extensions/IERC1155MetadataURI.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {IItemRegistry} from "./interfaces/IItemRegistry.sol";
import {ICharacterRegistry} from "./interfaces/ICharacterRegistry.sol";
import {IMarketConfig} from "./interfaces/IMarketConfig.sol";

/// @title GameItems
/// @notice Holds every item, Marks, and all Market Row funds (TECHSPEC §6). Immutable: no proxy, no upgrade.
/// @dev Items only move through game contracts (MINTER_ROLE) and the order book below. Direct transfers and
///      approvals always revert, so there is no approval to phish and no way around the market fee.
///      Escrowed asks are held as this contract's own pack balance; escrowed bids as native BNB.
///      Invariants (see test/invariant): address(this).balance == bidEscrowTotal + claimableTotal + feeAccrued,
///      and pack[this][id] == Σ remaining qty of resting asks for id.
contract GameItems is AccessControl, ReentrancyGuard, IERC1155, IERC1155MetadataURI {
    // ------------------------------------------------------------------ roles & constants
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");
    bytes32 public constant GUARDIAN_ROLE = keccak256("GUARDIAN_ROLE");
    bytes32 public constant FEE_ADMIN_ROLE = keccak256("FEE_ADMIN_ROLE");

    uint16 public constant MARKS_ID = 1;
    uint16 public constant FEE_CAP_BPS = 250; // 2.5%, can never be raised
    uint256 public constant MAX_FILLS = 30; // orders touched per taker (fills, expiries, self-trade cancels)
    uint40 public constant ORDER_TTL = 30 days;
    uint8 public constant MAX_OPEN_PER_ITEM = 20;

    ICharacterRegistry public immutable characters;
    IItemRegistry public immutable itemRegistry;
    IMarketConfig public immutable config;

    // ------------------------------------------------------------------ balances
    mapping(address => mapping(uint256 => uint256)) private _pack;
    mapping(address => mapping(uint256 => uint256)) private _stored;
    mapping(address => uint256) public slotsUsed;
    mapping(uint256 => uint256) public totalSupply;
    string private _uri;

    struct ItemMeta {
        uint16 stack;
        bool tradable;
        bool cached;
    }

    mapping(uint16 => ItemMeta) private _meta;

    // ------------------------------------------------------------------ order book
    struct Order {
        address owner;
        uint16 item;
        bool isBid;
        uint40 expiry;
        uint32 qty; // remaining
        uint96 price; // wei per unit
        uint64 prev; // toward head (older)
        uint64 next; // toward tail (newer)
    }

    struct Level {
        uint64 head;
        uint64 tail;
        uint64 total;
        uint96 better; // neighbouring price closer to the best price (0 = this is the best)
        uint96 worse; // neighbouring price further from the best price (0 = this is the last)
    }

    struct Side {
        uint96 best;
        mapping(uint96 => Level) levels;
    }

    mapping(uint16 => mapping(bool => Side)) private _book; // item => isBid => side
    mapping(uint64 => Order) private _orders;
    uint64 public nextOrderId = 1;
    mapping(address => mapping(uint16 => uint8)) public openOrders;

    /// @notice Completed fills per address, as buyer and as seller. Read by quests ("Market Day") and
    ///         reputation (PRD SOC-2).
    mapping(address => uint32) public buyFills;
    mapping(address => uint32) public sellFills;

    mapping(address => uint256) public claimable;
    uint256 public claimableTotal;
    uint256 public bidEscrowTotal;
    uint256 public feeAccrued;
    uint16 public feeBps;
    address public feeRecipient;
    bool public newOrdersPaused;

    // ------------------------------------------------------------------ events & errors
    event OrderPlaced(uint64 indexed id, address indexed owner, uint16 indexed item, bool isBid, uint96 price, uint32 qty);
    event OrderFilled(
        uint64 indexed makerId, uint16 indexed item, address maker, address taker, bool takerIsBid, uint96 price, uint32 qty, uint256 fee
    );
    event OrderRemoved(uint64 indexed id, uint8 reason); // 0 filled, 1 cancelled, 2 expired, 3 self-trade
    event Withdrawn(address indexed account, uint256 amount);
    event FeeChanged(uint16 bps);
    event FeeRecipientChanged(address recipient);
    event NewOrdersPaused(bool paused);
    event Stashed(address indexed owner, uint256 indexed id, int256 delta); // + into storage, − out

    error TransfersDisabled();
    error NotTrader();
    error NotTradable(uint16 item);
    error Paused();
    error BadPrice();
    error BadQty();
    error BadValue();
    error OrderTooSmall();
    error BadHint();
    error WouldCross();
    error TooManyOpenOrders();
    error NotOrderOwner();
    error UnknownOrder();
    error InsufficientBalance(uint256 id, uint256 have, uint256 need);
    error FeeAboveCap();
    error NothingToWithdraw();
    error TransferFailed();
    error ZeroAddress();
    error EscrowAccount();

    uint8 private constant REMOVED_FILLED = 0;
    uint8 private constant REMOVED_CANCELLED = 1;
    uint8 private constant REMOVED_EXPIRED = 2;
    uint8 private constant REMOVED_SELF_TRADE = 3;

    constructor(
        address admin,
        address guardian,
        ICharacterRegistry characters_,
        IItemRegistry items_,
        IMarketConfig config_,
        address feeRecipient_,
        uint16 feeBps_,
        string memory uri_
    ) {
        if (feeBps_ > FEE_CAP_BPS) revert FeeAboveCap();
        if (feeRecipient_ == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(FEE_ADMIN_ROLE, admin);
        _grantRole(GUARDIAN_ROLE, guardian);
        characters = characters_;
        itemRegistry = items_;
        config = config_;
        feeRecipient = feeRecipient_;
        feeBps = feeBps_;
        _uri = uri_;
    }

    // ================================================================== ERC-1155 surface (read-only)

    /// @notice Pack + storage. Items escrowed in resting asks belong to this contract until the order ends.
    function balanceOf(address account, uint256 id) public view returns (uint256) {
        return _pack[account][id] + _stored[account][id];
    }

    function balanceOfBatch(address[] calldata accounts, uint256[] calldata ids) external view returns (uint256[] memory out) {
        if (accounts.length != ids.length) revert BadQty();
        out = new uint256[](accounts.length);
        for (uint256 i; i < accounts.length; ++i) {
            out[i] = balanceOf(accounts[i], ids[i]);
        }
    }

    function packOf(address account, uint256 id) external view returns (uint256) {
        return _pack[account][id];
    }

    function storedOf(address account, uint256 id) external view returns (uint256) {
        return _stored[account][id];
    }

    function setApprovalForAll(address, bool) external pure {
        revert TransfersDisabled();
    }

    function isApprovedForAll(address, address) external pure returns (bool) {
        return false;
    }

    function safeTransferFrom(address, address, uint256, uint256, bytes calldata) external pure {
        revert TransfersDisabled();
    }

    function safeBatchTransferFrom(address, address, uint256[] calldata, uint256[] calldata, bytes calldata) external pure {
        revert TransfersDisabled();
    }

    function uri(uint256) external view returns (string memory) {
        return _uri;
    }

    function supportsInterface(bytes4 id) public view override(AccessControl, IERC165) returns (bool) {
        return id == type(IERC1155).interfaceId || id == type(IERC1155MetadataURI).interfaceId || super.supportsInterface(id);
    }

    // ================================================================== game contracts (MINTER_ROLE)

    /// @notice Incoming items are never refused, even if the Pack goes over capacity (ECONOMY §4).
    function mint(address to, uint16 id, uint256 amount) external onlyRole(MINTER_ROLE) {
        if (to == address(this) || to == address(0)) revert EscrowAccount();
        _addPack(to, id, amount);
        totalSupply[id] += amount;
        emit TransferSingle(msg.sender, address(0), to, id, amount);
    }

    /// @notice Burns from the Pack only (storage must be moved back first).
    function burn(address from, uint16 id, uint256 amount) external onlyRole(MINTER_ROLE) {
        if (from == address(this)) revert EscrowAccount();
        _subPack(from, id, amount);
        totalSupply[id] -= amount;
        emit TransferSingle(msg.sender, from, address(0), id, amount);
    }

    function burnBatch(address from, uint16[] calldata ids, uint256[] calldata amounts) external onlyRole(MINTER_ROLE) {
        if (ids.length != amounts.length) revert BadQty();
        if (from == address(this)) revert EscrowAccount();
        for (uint256 i; i < ids.length; ++i) {
            _subPack(from, ids[i], amounts[i]);
            totalSupply[ids[i]] -= amounts[i];
            emit TransferSingle(msg.sender, from, address(0), ids[i], amounts[i]);
        }
    }

    /// @notice Pack → storage. Storage capacity is enforced by GameActions.
    function stash(address owner, uint16 id, uint256 amount) external onlyRole(MINTER_ROLE) {
        if (owner == address(this)) revert EscrowAccount();
        _subPack(owner, id, amount);
        _stored[owner][id] += amount;
        // forge-lint: disable-next-line(unsafe-typecast) amounts are item counts, far below 2^255
        emit Stashed(owner, id, int256(amount));
    }

    function unstash(address owner, uint16 id, uint256 amount) external onlyRole(MINTER_ROLE) {
        if (owner == address(this)) revert EscrowAccount();
        uint256 have = _stored[owner][id];
        if (have < amount) revert InsufficientBalance(id, have, amount);
        _stored[owner][id] = have - amount;
        _addPack(owner, id, amount);
        // forge-lint: disable-next-line(unsafe-typecast) amounts are item counts, far below 2^255
        emit Stashed(owner, id, -int256(amount));
    }

    // ================================================================== Market Row

    /// @notice Limit order (GTC). Matches against the book first; any remainder rests until filled,
    ///         cancelled or expired (30 days). Bids must send exactly price × qty.
    /// @param betterHint/worseHint neighbouring price levels for a new level (see `findHint`); ignored when
    ///        the remainder joins an existing level or nothing rests.
    function placeLimit(
        uint16 item,
        bool isBid,
        uint96 price,
        uint32 qty,
        bool postOnly,
        uint96 betterHint,
        uint96 worseHint
    ) external payable nonReentrant returns (uint64 orderId, uint32 filled) {
        _checkOrder(item, price, qty);
        if (isBid) {
            if (msg.value != uint256(price) * qty) revert BadValue();
        } else {
            if (msg.value != 0) revert BadValue();
            _escrowAsk(item, qty);
        }
        if (postOnly && _crosses(item, isBid, price)) revert WouldCross();

        uint256 spent;
        (filled, spent) = _match(item, isBid, price, qty);
        uint32 rest = qty - filled;
        if (isBid) {
            // price improvement and unspent budget beyond what rests go back to the taker
            uint256 restValue = uint256(price) * rest;
            _credit(msg.sender, msg.value - spent - restValue);
            if (rest > 0) bidEscrowTotal += restValue;
        }
        if (rest > 0) {
            _chargeListing();
            orderId = _rest(item, isBid, price, rest, betterHint, worseHint);
        }
    }

    /// @notice Market buy: IOC up to `maxPrice`. Send maxPrice × qty; anything unspent becomes claimable.
    function marketBuy(uint16 item, uint32 qty, uint96 maxPrice) external payable nonReentrant returns (uint32 filled) {
        _checkOrder(item, maxPrice, qty);
        if (msg.value != uint256(maxPrice) * qty) revert BadValue();
        uint256 spent;
        (filled, spent) = _match(item, true, maxPrice, qty);
        _credit(msg.sender, msg.value - spent);
    }

    /// @notice Market sell: IOC down to `minPrice`. Unfilled items return to the Pack.
    function marketSell(uint16 item, uint32 qty, uint96 minPrice) external nonReentrant returns (uint32 filled) {
        _checkOrder(item, minPrice, qty);
        _escrowAsk(item, qty);
        (filled,) = _match(item, false, minPrice, qty);
        uint32 rest = qty - filled;
        if (rest > 0) _moveItems(address(this), msg.sender, item, rest);
    }

    /// @notice Always works, including while new orders are paused.
    function cancel(uint64 orderId) external nonReentrant {
        Order storage o = _orders[orderId];
        if (o.owner == address(0)) revert UnknownOrder();
        if (o.owner != msg.sender) revert NotOrderOwner();
        _removeAndRefund(orderId, REMOVED_CANCELLED);
    }

    /// @notice Anyone may clear expired orders; escrow goes back to each owner. Ids already gone or not yet
    ///         expired are skipped, so two keepers racing on the same batch both succeed.
    function purgeExpired(uint64[] calldata orderIds) external nonReentrant {
        for (uint256 i; i < orderIds.length; ++i) {
            Order storage o = _orders[orderIds[i]];
            if (o.owner == address(0) || o.expiry > block.timestamp) continue;
            _removeAndRefund(orderIds[i], REMOVED_EXPIRED);
        }
    }

    /// @notice Pull payment. Always works, including while new orders are paused.
    function withdraw() external nonReentrant {
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        claimable[msg.sender] = 0;
        claimableTotal -= amount;
        emit Withdrawn(msg.sender, amount);
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function withdrawFees() external nonReentrant {
        if (msg.sender != feeRecipient) revert NotOrderOwner();
        uint256 amount = feeAccrued;
        if (amount == 0) revert NothingToWithdraw();
        feeAccrued = 0;
        emit Withdrawn(msg.sender, amount);
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    // ------------------------------------------------------------------ admin (documented owner powers, TECHSPEC §2)

    function setFee(uint16 bps) external onlyRole(FEE_ADMIN_ROLE) {
        if (bps > FEE_CAP_BPS) revert FeeAboveCap();
        feeBps = bps;
        emit FeeChanged(bps);
    }

    function setFeeRecipient(address recipient) external onlyRole(FEE_ADMIN_ROLE) {
        if (recipient == address(0)) revert ZeroAddress();
        feeRecipient = recipient;
        emit FeeRecipientChanged(recipient);
    }

    /// @notice Emergency switch for new orders only. Cancel and withdraw are never affected.
    function pauseNewOrders(bool paused) external onlyRole(GUARDIAN_ROLE) {
        newOrdersPaused = paused;
        emit NewOrdersPaused(paused);
    }

    function setURI(string calldata uri_) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _uri = uri_;
    }

    // ------------------------------------------------------------------ views

    function order(uint64 id) external view returns (Order memory) {
        return _orders[id];
    }

    function bestPrice(uint16 item, bool isBid) external view returns (uint96) {
        return _book[item][isBid].best;
    }

    function level(uint16 item, bool isBid, uint96 price) external view returns (Level memory) {
        return _book[item][isBid].levels[price];
    }

    /// @notice Up to `n` levels from the best price: prices and total resting quantity.
    function levels(uint16 item, bool isBid, uint256 n) external view returns (uint96[] memory prices, uint64[] memory totals) {
        Side storage s = _book[item][isBid];
        prices = new uint96[](n);
        totals = new uint64[](n);
        uint96 p = s.best;
        uint256 i;
        for (; i < n && p != 0; ++i) {
            prices[i] = p;
            totals[i] = s.levels[p].total;
            p = s.levels[p].worse;
        }
        assembly ("memory-safe") {
            mstore(prices, i)
            mstore(totals, i)
        }
    }

    /// @notice Neighbouring levels for a new price, for use as placeLimit hints. Off-chain helper (O(levels)).
    function findHint(uint16 item, bool isBid, uint96 price) external view returns (uint96 better, uint96 worse) {
        Side storage s = _book[item][isBid];
        uint96 p = s.best;
        while (p != 0 && !_isBetter(isBid, price, p)) {
            if (p == price) return (s.levels[p].better, s.levels[p].worse);
            better = p;
            p = s.levels[p].worse;
        }
        worse = p;
    }

    /// @notice A price is valid when it has at most 3 significant digits (e.g. 1230 ok, 1234 not).
    function isValidTick(uint256 price) public pure returns (bool) {
        if (price == 0) return false;
        while (price >= 1000 && price % 10 == 0) {
            price /= 10;
        }
        return price < 1000;
    }

    // ================================================================== internals: market

    function _checkOrder(uint16 item, uint96 price, uint32 qty) private {
        if (newOrdersPaused) revert Paused();
        uint32 id = characters.charOf(msg.sender);
        if (id == 0 || characters.farmRank(id) < config.marketRank()) revert NotTrader();
        if (!_metaOf(item).tradable) revert NotTradable(item);
        if (qty == 0) revert BadQty();
        if (!isValidTick(price)) revert BadPrice();
        if (uint256(price) * qty < config.minOrderValue()) revert OrderTooSmall();
    }

    function _escrowAsk(uint16 item, uint32 qty) private {
        _moveItems(msg.sender, address(this), item, qty);
    }

    function _chargeListing() private {
        uint256 fee = config.listingFeeMilliMarks();
        if (fee == 0) return;
        _subPack(msg.sender, MARKS_ID, fee);
        totalSupply[MARKS_ID] -= fee;
        emit TransferSingle(msg.sender, msg.sender, address(0), MARKS_ID, fee);
    }

    function _crosses(uint16 item, bool takerIsBid, uint96 limit) private view returns (bool) {
        uint96 best = _book[item][!takerIsBid].best;
        return best != 0 && (takerIsBid ? best <= limit : best >= limit);
    }

    /// @dev Walks the opposite side from its best price. Every touched order counts toward MAX_FILLS so gas
    ///      is bounded even when expired or self-owned orders sit at the top of the book.
    function _match(uint16 item, bool takerIsBid, uint96 limit, uint32 qty) private returns (uint32 filled, uint256 spent) {
        Side storage opp = _book[item][!takerIsBid];
        uint256 touched;
        while (filled < qty && touched < MAX_FILLS) {
            uint96 p = opp.best;
            if (p == 0 || (takerIsBid ? p > limit : p < limit)) break;
            uint64 oid = opp.levels[p].head;
            Order storage m = _orders[oid];
            ++touched;
            if (m.expiry <= block.timestamp) {
                _removeAndRefund(oid, REMOVED_EXPIRED);
                continue;
            }
            if (m.owner == msg.sender) {
                _removeAndRefund(oid, REMOVED_SELF_TRADE);
                continue;
            }
            uint32 q = qty - filled < m.qty ? qty - filled : m.qty;
            uint256 value = uint256(p) * q;
            uint256 fee = value * feeBps / 10_000;
            address maker = m.owner;
            (address buyer, address seller) = takerIsBid ? (msg.sender, maker) : (maker, msg.sender);

            // items: asks (maker or taker) are already escrowed in this contract
            _moveItems(address(this), buyer, item, q);
            // BNB: a taker bid pays from msg.value; a maker bid pays from its escrow
            if (takerIsBid) spent += value;
            else bidEscrowTotal -= value;
            _credit(seller, value - fee);
            feeAccrued += fee;

            ++buyFills[buyer];
            ++sellFills[seller];
            emit OrderFilled(oid, item, maker, msg.sender, takerIsBid, p, q, fee);
            filled += q;
            m.qty -= q;
            opp.levels[p].total -= q;
            if (m.qty == 0) _unlink(oid, REMOVED_FILLED);
        }
    }

    function _rest(uint16 item, bool isBid, uint96 price, uint32 qty, uint96 betterHint, uint96 worseHint)
        private
        returns (uint64 id)
    {
        if (openOrders[msg.sender][item] >= MAX_OPEN_PER_ITEM) revert TooManyOpenOrders();
        Side storage s = _book[item][isBid];
        Level storage lv = s.levels[price];
        if (lv.head == 0) _insertLevel(s, isBid, price, betterHint, worseHint);

        id = nextOrderId++;
        _orders[id] = Order({
            owner: msg.sender,
            item: item,
            isBid: isBid,
            // forge-lint: disable-next-line(unsafe-typecast) uint40 seconds last until year 36812
            expiry: uint40(block.timestamp) + ORDER_TTL,
            qty: qty,
            price: price,
            prev: lv.tail,
            next: 0
        });
        if (lv.tail != 0) _orders[lv.tail].next = id;
        else lv.head = id;
        lv.tail = id;
        lv.total += qty;
        ++openOrders[msg.sender][item];
        emit OrderPlaced(id, msg.sender, item, isBid, price, qty);
    }

    /// @dev O(1) insertion: the caller supplies the neighbouring prices and we only verify them.
    function _insertLevel(Side storage s, bool isBid, uint96 price, uint96 better, uint96 worse) private {
        if (s.best == 0) {
            if (better != 0 || worse != 0) revert BadHint();
            s.best = price;
            return;
        }
        if (better == 0) {
            // new best price
            if (worse != s.best || !_isBetter(isBid, price, worse)) revert BadHint();
            s.best = price;
        } else {
            Level storage b = s.levels[better];
            if (b.head == 0 || !_isBetter(isBid, better, price) || b.worse != worse) revert BadHint();
            if (worse != 0 && !_isBetter(isBid, price, worse)) revert BadHint();
            b.worse = price;
        }
        if (worse != 0) s.levels[worse].better = price;
        Level storage lv = s.levels[price];
        lv.better = better;
        lv.worse = worse;
    }

    function _removeAndRefund(uint64 id, uint8 reason) private {
        Order storage o = _orders[id];
        uint32 qty = o.qty;
        address owner = o.owner;
        if (o.isBid) {
            uint256 value = uint256(o.price) * qty;
            bidEscrowTotal -= value;
            _credit(owner, value);
        } else {
            _moveItems(address(this), owner, o.item, qty);
        }
        _book[o.item][o.isBid].levels[o.price].total -= qty;
        _unlink(id, reason);
    }

    /// @dev Removes the order from its level (and the level from the side when it empties).
    function _unlink(uint64 id, uint8 reason) private {
        Order storage o = _orders[id];
        Side storage s = _book[o.item][o.isBid];
        Level storage lv = s.levels[o.price];
        if (o.prev != 0) _orders[o.prev].next = o.next;
        else lv.head = o.next;
        if (o.next != 0) _orders[o.next].prev = o.prev;
        else lv.tail = o.prev;

        if (lv.head == 0) {
            uint96 better = lv.better;
            uint96 worse = lv.worse;
            if (better != 0) s.levels[better].worse = worse;
            else s.best = worse;
            if (worse != 0) s.levels[worse].better = better;
            delete s.levels[o.price];
        }
        --openOrders[o.owner][o.item];
        emit OrderRemoved(id, reason);
        delete _orders[id];
    }

    function _credit(address to, uint256 amount) private {
        if (amount == 0) return;
        claimable[to] += amount;
        claimableTotal += amount;
    }

    function _isBetter(bool isBid, uint96 a, uint96 b) private pure returns (bool) {
        return isBid ? a > b : a < b;
    }

    // ================================================================== internals: balances & Pack slots

    function _metaOf(uint16 id) private returns (ItemMeta memory m) {
        m = _meta[id];
        if (!m.cached) {
            IItemRegistry.Item memory it = itemRegistry.item(id); // reverts for unknown ids
            m = ItemMeta({stack: it.stack, tradable: it.tradable, cached: true});
            _meta[id] = m; // safe to cache: the catalog is append-only
        }
    }

    function _moveItems(address from, address to, uint16 id, uint256 amount) private {
        _subPack(from, id, amount);
        _addPack(to, id, amount);
        emit TransferSingle(msg.sender, from, to, id, amount);
    }

    function _addPack(address account, uint16 id, uint256 amount) private {
        uint256 before = _pack[account][id];
        uint256 after_ = before + amount;
        _pack[account][id] = after_;
        _updateSlots(account, id, before, after_);
    }

    function _subPack(address account, uint16 id, uint256 amount) private {
        uint256 before = _pack[account][id];
        if (before < amount) revert InsufficientBalance(id, before, amount);
        uint256 after_ = before - amount;
        _pack[account][id] = after_;
        _updateSlots(account, id, before, after_);
    }

    /// @dev Slots used by an item = ceil(balance / stack). Marks and other stack-0 items never count, and
    ///      neither does this contract's own escrow balance.
    function _updateSlots(address account, uint16 id, uint256 before, uint256 after_) private {
        if (account == address(this)) return;
        uint16 stack = _metaOf(id).stack;
        if (stack == 0) return;
        uint256 a = (before + stack - 1) / stack;
        uint256 b = (after_ + stack - 1) / stack;
        if (b > a) slotsUsed[account] += b - a;
        else if (a > b) slotsUsed[account] -= a - b;
    }
}
