// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {FixedPointMathLib} from "solady/utils/FixedPointMathLib.sol";
import {CharacterRegistry} from "./CharacterRegistry.sol";
import {EconomyConfig} from "./EconomyConfig.sol";
import {GameActions} from "./GameActions.sol";
import {IGameItems} from "./interfaces/IGameItems.sol";
import {IItemRegistry} from "./interfaces/IItemRegistry.sol";

/// @title Board
/// @notice The main Marks faucet: Notice Board orders, Quartermaster bulk orders and event orders
///         (ECONOMY §7, TECHSPEC §7). UUPS behind the timelock. The NPC shop and Pim live in Shop.
/// @dev Orders are filled lazily from (character, nonce, time) with base weights only, so `boardOf` (a view)
///      shows exactly what a later transaction will see. The live multiplier m only sets the payment.
contract Board is Initializable, AccessControlUpgradeable, PausableUpgradeable, UUPSUpgradeable {
    using FixedPointMathLib for uint256;

    bytes32 public constant GUARDIAN_ROLE = keccak256("GUARDIAN_ROLE");
    bytes32 public constant CATALOG_ROLE = keccak256("CATALOG_ROLE"); // append-only order pool
    bytes32 public constant PROJECT_ROLE = keccak256("PROJECT_ROLE"); // Silver contributor bonus slot

    uint16 public constant MARKS_ID = 1;
    uint32 public constant REFILL = 17_280; // one Notice Board slot every 4.8h
    uint32 public constant BULK_REFILL = 1 days;
    uint256 public constant E_PER_HEAD_DAY = 45_000; // milli-E of orders delivered per active head per day
    uint256 public constant ORDER_E_MIN = 10_000; // milli-E, grows to MAX by Farm Rank 20
    uint256 public constant ORDER_E_MAX = 25_000;
    uint256 public constant BULK_E_MIN = 60_000;
    uint256 public constant BULK_E_MAX = 120_000;
    uint256 public constant EVENT_ORDER_E = 20_000;
    uint256 public constant POOL_MAX_E = 60_000; // order goods are everyday goods, never rare finds
    uint256 public constant MAX_POOL = 64; // each new order reads the whole pool: deliver stays ≤ ~660k gas
    uint256 private constant LN2_WAD = 693_147_180_559_945_309;

    // order slots: 0..5 Notice Board, 6 Quartermaster, 7..8 event
    uint256 public constant BULK_SLOT = 6;
    uint256 public constant EVENT_SLOT = 7;
    uint256 public constant SLOTS = 9;

    CharacterRegistry public immutable characters;
    IGameItems public immutable gameItems;
    IItemRegistry public immutable itemRegistry;
    EconomyConfig public immutable config;
    GameActions public immutable game;
    uint16 private immutable _first1; // Tock's first order per profession: 2 Wheat / Stone / Wood
    uint16 private immutable _first2;
    uint16 private immutable _first3;

    struct PoolItem {
        uint16 item;
        uint16 weightBps; // base weight, the NPC Director's orderWeight multiplies it
        uint8 minRank; // Farm Rank needed to make it (recipes and region unlocks)
        uint8 profession;
        bool raw; // T0: counts for "one order of your own profession"
        uint8 unlockKind; // T0 unlock, as in ItemRegistry.Details
        uint8 unlockValue;
        uint64 energyMilli;
        uint32 directorWeight; // EconomyConfig.orderWeight copied by syncWeights (it moves at most daily)
    }

    struct Who {
        uint32 id;
        uint8 prof;
        uint8 rank;
        uint8 level; // active profession
    }

    struct Order {
        uint16 item; // 0 = empty
        uint16 qty;
        uint16 bBps; // per-order bonus b; 0 on event orders
        uint16 eventId; // event orders: the event that posted them
    }

    struct CharBoard {
        bool started;
        uint40 refillAt;
        uint40 bulkAt;
        uint40 silverUntil; // Silver contributor: +1 Notice Board slot until then
        uint32 nonce;
    }

    struct Demand {
        uint192 dWad; // decayed units delivered (half-life 24h), WAD
        uint64 at;
    }

    PoolItem[] private _pool;
    uint256 public poolWeight;
    mapping(uint16 => uint256) private _poolIndex; // item => index + 1
    mapping(uint16 => Demand) private _demand;

    mapping(uint32 => Order[SLOTS]) private _orders;
    mapping(uint32 => CharBoard) private _boards;
    mapping(uint32 => uint32) public ordersDelivered; // read by quests (Notice Board tutorial step)
    mapping(uint32 => uint256) public orderMarks; // UTC day => milli-Marks paid by orders, for the weekly quest budget

    event OrderDelivered(uint32 indexed charId, uint8 slot, uint16 indexed item, uint256 qty, uint256 energyMilli, uint256 marks);
    event OrderRerolled(uint32 indexed charId, uint8 slot);
    event PoolItemAdded(uint16 indexed item, uint16 weightBps, uint8 minRank);

    error NoCharacter();
    error EmptySlot(uint8 slot);
    error WrongOrder(uint8 slot, uint16 item, uint16 qty);
    error CannotReroll(uint8 slot);
    error BadAmount();
    error BadPoolItem(uint16 item);

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor(
        CharacterRegistry characters_,
        IGameItems gameItems_,
        IItemRegistry itemRegistry_,
        EconomyConfig config_,
        GameActions game_,
        uint16[3] memory firstOrderItems
    ) {
        characters = characters_;
        gameItems = gameItems_;
        itemRegistry = itemRegistry_;
        config = config_;
        game = game_;
        _first1 = firstOrderItems[0];
        _first2 = firstOrderItems[1];
        _first3 = firstOrderItems[2];
        _disableInitializers();
    }

    function initialize(address admin, address guardian, address catalogAdmin) external initializer {
        __AccessControl_init();
        __Pausable_init();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(GUARDIAN_ROLE, guardian);
        _grantRole(CATALOG_ROLE, catalogAdmin);
    }

    // ================================================================== catalog (append-only)

    function addPoolItems(uint16[] calldata items, uint16[] calldata weights, uint8[] calldata minRanks)
        external
        onlyRole(CATALOG_ROLE)
    {
        if (items.length != weights.length || items.length != minRanks.length) revert BadAmount();
        if (_pool.length + items.length > MAX_POOL) revert BadAmount();
        for (uint256 i; i < items.length; ++i) {
            uint16 id = items[i];
            if (_poolIndex[id] != 0 || weights[i] == 0 || !itemRegistry.exists(id)) revert BadPoolItem(id);
            IItemRegistry.Item memory it = itemRegistry.item(id);
            IItemRegistry.Details memory d = itemRegistry.details(id);
            if (it.energyMilli > POOL_MAX_E) revert BadPoolItem(id);
            _pool.push(
                PoolItem(
                    id, weights[i], minRanks[i], it.profession, it.class == IItemRegistry.ItemClass.T0, d.unlockKind, d.unlockValue,
                    it.energyMilli, config.orderWeight(id)
                )
            );
            _poolIndex[id] = _pool.length;
            poolWeight += weights[i];
            emit PoolItemAdded(id, weights[i], minRanks[i]);
        }
    }

    /// @notice Copies the NPC Director's order weights from EconomyConfig. Anyone may call it; the Mayor does
    ///         right after changing weights, so orders never read EconomyConfig once per pool item.
    function syncWeights() external {
        for (uint256 i; i < _pool.length; ++i) {
            _pool[i].directorWeight = config.orderWeight(_pool[i].item);
        }
    }

    // ================================================================== Notice Board

    /// @notice Delivers the order in `slot`. `item` and `qty` must match what `boardOf` showed, so a board that
    ///         refilled in between can never take different goods than the Keeper approved.
    function deliver(uint8 slot, uint16 item, uint16 qty) external whenNotPaused {
        Who memory w = _who(_charId());
        uint32 id = w.id;
        (Order[SLOTS] memory orders, CharBoard memory b) = _view(w);
        Order memory o = orders[slot];
        if (o.item == 0) revert EmptySlot(slot);
        if (o.item != item || o.qty != qty) revert WrongOrder(slot, o.item, o.qty);

        gameItems.burn(msg.sender, item, qty);
        uint256 e = uint256(_energy(item)) * qty;
        uint256 pay;
        if (slot >= EVENT_SLOT) {
            (, EconomyConfig.EventDef memory ev) = config.activeEvent();
            gameItems.mint(msg.sender, ev.ticketItem, e / 1000); // one Festival Ticket per E
        } else {
            pay = e * multiplierBps(item) / 10_000 * o.bBps / 10_000;
            _recordDemand(item, qty);
            gameItems.mint(msg.sender, MARKS_ID, pay);
            orderMarks[uint32(block.timestamp / 1 days)] += pay;
        }
        delete orders[slot];
        _store(id, orders, b);
        ++ordersDelivered[id];
        emit OrderDelivered(id, slot, item, qty, e, pay);

        uint256 xp = e / 2 * (10_000 + game.freshEmberBps(w.rank)) / 10_000;
        // forge-lint: disable-next-line(unsafe-typecast) XP of one order is far below 2^64
        characters.addFarmXp(id, uint64(xp));
    }

    /// @notice Replaces a Notice Board order for the reroll fee. Quartermaster and event orders can't be rerolled.
    function reroll(uint8 slot) external whenNotPaused {
        Who memory w = _who(_charId());
        (Order[SLOTS] memory orders, CharBoard memory b) = _view(w);
        if (slot >= BULK_SLOT || orders[slot].item == 0) revert CannotReroll(slot);
        gameItems.burn(msg.sender, MARKS_ID, config.rerollFee());
        delete orders[slot];
        _ensureOwnOrder(w, orders, b, slot);
        _store(w.id, orders, b);
        emit OrderRerolled(w.id, slot);
    }

    /// @notice The board as the next transaction will find it (refills applied).
    function boardOf(uint32 id) external view returns (Order[SLOTS] memory orders) {
        (orders,) = _view(_who(id));
    }

    /// @notice Live multiplier m for an order item, in bps: clamp(√(target / delivery rate), 0.6, 1.5) with
    ///         target = τ_i × tauScale × A (ECONOMY §7).
    function multiplierBps(uint16 item) public view returns (uint256) {
        uint256 idx = _poolIndex[item];
        if (idx == 0) return 10_000;
        PoolItem memory p = _pool[idx - 1];
        uint256 rateWad = _decayed(_demand[item]).mulWad(LN2_WAD); // units per day
        if (rateWad == 0) return EconomyConfig(config).M_MAX();
        uint256 tauWad = uint256(p.weightBps) * E_PER_HEAD_DAY * 1e18 / (poolWeight * p.energyMilli);
        uint256 target = tauWad * config.param(EconomyConfig.Param.TAU_SCALE) / 10_000 * game.activeNow() / 1000;
        uint256 mWad = FixedPointMathLib.sqrt(target * 1e18 / rateWad * 1e18);
        return FixedPointMathLib.clamp(mWad / 1e14, config.M_MIN(), config.M_MAX());
    }

    // ================================================================== ProjectBoard, guardian

    function grantSilver(uint32 id, uint40 until) external onlyRole(PROJECT_ROLE) {
        _boards[id].silverUntil = until;
    }

    function pause(bool paused_) external onlyRole(GUARDIAN_ROLE) {
        if (paused_) _pause();
        else _unpause();
    }

    /// @notice Notice Board slots by Farm Rank: 3, 4 at Rank 5, 5 at Rank 10 (+1 Silver).
    function slotsFor(uint32 id) public view returns (uint256) {
        return _slots(characters.farmRank(id), _boards[id].silverUntil);
    }

    function _slots(uint8 rank, uint40 silverUntil) private view returns (uint256 n) {
        n = rank >= 10 ? 5 : rank >= 5 ? 4 : 3;
        if (silverUntil > block.timestamp) ++n;
    }

    // ================================================================== internals: lazy board

    /// @dev Applies every refill due by now to a copy of the board: Tock's first order, one Notice Board order
    ///      per 4.8h up to the slot count, the Quartermaster's daily order, and event orders while one runs.
    function _view(Who memory w) private view returns (Order[SLOTS] memory orders, CharBoard memory b) {
        orders = _orders[w.id];
        b = _boards[w.id];
        if (!b.started) {
            orders[0] = Order(w.prof == 1 ? _first1 : w.prof == 2 ? _first2 : _first3, 2, 10_000, 0);
            (b.started, b.refillAt) = (true, characters.character(w.id).createdAt); // refills count from the claim
        }
        uint256 slots = _slots(w.rank, b.silverUntil);
        while (b.refillAt <= block.timestamp) {
            uint256 empty = slots;
            for (uint256 i; i < slots; ++i) {
                if (orders[i].item == 0) {
                    empty = i;
                    break;
                }
            }
            if (empty == slots) {
                b.refillAt = uint40(block.timestamp);
                break;
            }
            _ensureOwnOrder(w, orders, b, empty);
            b.refillAt += REFILL;
        }
        if (orders[BULK_SLOT].item == 0 && b.bulkAt <= block.timestamp && game.effects() & game.EFFECT_QUARTERMASTER() != 0) {
            orders[BULK_SLOT] = _newOrder(w, b, BULK_E_MIN, BULK_E_MAX, false);
            b.bulkAt = uint40(block.timestamp + BULK_REFILL);
        }
        _eventOrders(w, orders, b);
    }

    function _eventOrders(Who memory w, Order[SLOTS] memory orders, CharBoard memory b) private view {
        (uint16 evId, EconomyConfig.EventDef memory ev) = config.activeEvent();
        for (uint256 i = EVENT_SLOT; i < SLOTS; ++i) {
            if (orders[i].item != 0 && orders[i].eventId != evId) delete orders[i]; // the event ended
            if (evId == 0 || orders[i].item != 0) continue;
            uint16 item = ev.orderItems[_rand(w.id, ++b.nonce) % 3];
            if (item == 0) item = _newOrder(w, b, EVENT_ORDER_E, EVENT_ORDER_E, false).item;
            uint256 q = (EVENT_ORDER_E + _energy(item) / 2) / _energy(item);
            // forge-lint: disable-next-line(unsafe-typecast) at most 20 units
            orders[i] = Order(item, uint16(q == 0 ? 1 : q), 0, evId);
        }
    }

    /// @dev Fills `slot`, picking from the character's own raw resources when no other order is its own.
    function _ensureOwnOrder(Who memory w, Order[SLOTS] memory orders, CharBoard memory b, uint256 slot) private view {
        bool hasOwn;
        for (uint256 i; i < BULK_SLOT; ++i) {
            uint256 idx = _poolIndex[orders[i].item];
            if (idx != 0 && _pool[idx - 1].profession == w.prof) hasOwn = true;
        }
        uint256 span = ORDER_E_MAX - ORDER_E_MIN;
        uint256 eTarget = ORDER_E_MIN + span * (w.rank >= 20 ? 20 : w.rank) / 20;
        orders[slot] = _newOrder(w, b, eTarget * 8 / 10, eTarget * 12 / 10, !hasOwn);
    }

    /// @dev Weighted pick over eligible pool items (base weight × NPC Director weight), qty for E in [eMin, eMax].
    function _newOrder(Who memory who, CharBoard memory b, uint256 eMin, uint256 eMax, bool ownOnly)
        private
        view
        returns (Order memory o)
    {
        (uint8 prof, uint8 rank, uint8 level) = (who.prof, who.rank, who.level);
        uint256 n = _pool.length;
        uint256[] memory w = new uint256[](n);
        uint256 total;
        for (uint256 pass; pass < 2 && total == 0; ++pass) {
            bool own = ownOnly && pass == 0; // no own raw resource unlocked: fall back to the whole pool
            for (uint256 i; i < n; ++i) {
                PoolItem memory p = _pool[i];
                bool ok = rank >= p.minRank;
                if (own) {
                    ok = ok && p.raw && p.profession == prof
                        && !(p.unlockKind == 1 && level < p.unlockValue) && !(p.unlockKind == 2 && rank < p.unlockValue);
                }
                w[i] = ok ? uint256(p.weightBps) * p.directorWeight : 0;
                total += w[i];
            }
        }
        uint256 r = _rand(who.id, ++b.nonce);
        uint256 pick = r % total;
        uint256 k;
        while (pick >= w[k]) pick -= w[k++];
        PoolItem memory chosen = _pool[k];
        uint256 e = eMin + (r >> 128) % (eMax - eMin + 1);
        uint256 qty = (e + chosen.energyMilli / 2) / chosen.energyMilli;
        // forge-lint: disable-next-line(unsafe-typecast) qty × E ≤ 120E, so a few hundred units at most
        o = Order(chosen.item, uint16(qty == 0 ? 1 : qty), uint16(10_000 + (r >> 64) % 2_001), 0);
    }

    function _store(uint32 id, Order[SLOTS] memory orders, CharBoard memory b) private {
        for (uint256 i; i < SLOTS; ++i) {
            _orders[id][i] = orders[i];
        }
        _boards[id] = b;
    }

    /// @dev shortcut: board randomness is keccak(char, nonce, refill time) — predictable to the Keeper, which
    ///      only lets them guess which order comes next. Move to VRF if order value ever makes that worth gaming.
    function _rand(uint32 id, uint32 nonce) private pure returns (uint256) {
        return uint256(keccak256(abi.encode(id, nonce)));
    }

    // ================================================================== internals: demand & helpers

    function _recordDemand(uint16 item, uint16 qty) private {
        Demand storage d = _demand[item];
        // forge-lint: disable-next-line(unsafe-typecast) decayed totals stay far below 2^192
        (d.dWad, d.at) = (uint192(_decayed(d) + uint256(qty) * 1e18), uint64(block.timestamp));
    }

    function _decayed(Demand memory d) private view returns (uint256) {
        if (d.dWad == 0) return 0;
        // forge-lint: disable-next-line(unsafe-typecast) elapsed seconds × ln2 fits int256
        int256 x = -int256((block.timestamp - d.at) * LN2_WAD / 1 days);
        return uint256(d.dWad).mulWad(uint256(FixedPointMathLib.expWad(x)));
    }

    function _energy(uint16 item) private view returns (uint64) {
        uint256 idx = _poolIndex[item];
        return idx != 0 ? _pool[idx - 1].energyMilli : itemRegistry.item(item).energyMilli;
    }

    function _who(uint32 id) private view returns (Who memory w) {
        uint8 prof = characters.professionOf(id);
        w = Who(id, prof, characters.farmRank(id), characters.profLevel(id, prof));
    }

    function _charId() private view returns (uint32 id) {
        id = characters.charOf(msg.sender);
        if (id == 0) revert NoCharacter();
    }

    function _authorizeUpgrade(address) internal override onlyRole(DEFAULT_ADMIN_ROLE) {}
}
