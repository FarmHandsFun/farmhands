// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {CharacterRegistry} from "./CharacterRegistry.sol";
import {EconomyConfig} from "./EconomyConfig.sol";
import {IGameItems} from "./interfaces/IGameItems.sol";
import {IItemRegistry} from "./interfaces/IItemRegistry.sol";

/// @title Shop
/// @notice The NPC price band, Pim's cart and the event shop (ECONOMY §6, §13–§14): the shop sells NPC-band
///         items at the ceiling c × E, the collector buys them at the floor f × E (capped per day), Pim sells 3 decor
///         a week, and the running event trades its limited decor for that event's Festival Tickets.
///         Every price here is a Marks sink or a capped faucet. UUPS behind the timelock.
contract Shop is Initializable, AccessControlUpgradeable, PausableUpgradeable, UUPSUpgradeable {
    bytes32 public constant GUARDIAN_ROLE = keccak256("GUARDIAN_ROLE");
    bytes32 public constant CATALOG_ROLE = keccak256("CATALOG_ROLE"); // append-only Pim stock

    uint16 public constant MARKS_ID = 1;
    uint256 public constant FLOOR_CAP_PER_DAY = 50_000; // milli-Marks the collector pays per character per day
    uint256 public constant PIM_PRICE_BPS = 25_000; // 2.5 × E
    uint256 public constant PIM_PER_WEEK = 3;

    CharacterRegistry public immutable characters;
    IGameItems public immutable gameItems;
    IItemRegistry public immutable itemRegistry;
    EconomyConfig public immutable config;

    struct Buyer {
        uint32 floorDay;
        uint32 floorToday; // milli-Marks paid by the collector that day
        uint32 pimWeek;
        uint8 pimBought; // bitmask over the week's offer
    }

    uint16[] private _pimStock;
    mapping(uint32 => Buyer) private _buyers;

    event NpcTrade(uint32 indexed charId, uint16 indexed item, uint256 qty, bool bought, uint256 marks);
    event PimSale(uint32 indexed charId, uint16 indexed item, uint256 marks);
    event EventShopSale(uint32 indexed charId, uint16 indexed eventId, uint16 item, uint256 tickets);

    error NoCharacter();
    error BadAmount();
    error NotSoldHere(uint16 item);
    error FloorCapReached();
    error NotOffered(uint16 item);
    error NoEvent();

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor(CharacterRegistry characters_, IGameItems gameItems_, IItemRegistry itemRegistry_, EconomyConfig config_) {
        characters = characters_;
        gameItems = gameItems_;
        itemRegistry = itemRegistry_;
        config = config_;
        _disableInitializers();
    }

    function initialize(address admin, address guardian, address catalogAdmin) external initializer {
        __AccessControl_init();
        __Pausable_init();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(GUARDIAN_ROLE, guardian);
        _grantRole(CATALOG_ROLE, catalogAdmin);
    }

    function addPimStock(uint16[] calldata decor) external onlyRole(CATALOG_ROLE) {
        for (uint256 i; i < decor.length; ++i) {
            if (!itemRegistry.exists(decor[i]) || itemRegistry.item(decor[i]).class != IItemRegistry.ItemClass.DECOR) {
                revert NotOffered(decor[i]); // plain decor only: Pim never sells showpieces or rare finds
            }
            _pimStock.push(decor[i]);
        }
    }

    /// @notice NPC shop: any NPC-band item at the ceiling c × E, paid in Marks (burned).
    function npcBuy(uint16 item, uint16 qty) external whenNotPaused {
        uint32 id = _charId();
        if (qty == 0) revert BadAmount();
        IItemRegistry.Item memory it = itemRegistry.item(item);
        if (!it.npcBand) revert NotSoldHere(item);
        uint256 cost = uint256(it.energyMilli) * qty * config.param(EconomyConfig.Param.C) / 10_000;
        gameItems.burn(msg.sender, MARKS_ID, cost);
        gameItems.mint(msg.sender, item, qty);
        emit NpcTrade(id, item, qty, true, cost);
    }

    /// @notice NPC collector: buys NPC-band items at the floor f × E, up to 50 Marks per character per day.
    ///         Sells as many as fit under the cap and returns how many.
    function npcSell(uint16 item, uint16 qty) external whenNotPaused returns (uint256 sold) {
        uint32 id = _charId();
        IItemRegistry.Item memory it = itemRegistry.item(item);
        if (!it.npcBand) revert NotSoldHere(item);
        Buyer storage b = _buyers[id];
        uint32 today = uint32(block.timestamp / 1 days);
        if (b.floorDay != today) (b.floorDay, b.floorToday) = (today, 0);
        uint256 unit = uint256(it.energyMilli) * config.param(EconomyConfig.Param.F) / 10_000;
        sold = (FLOOR_CAP_PER_DAY - b.floorToday) / unit;
        if (sold > qty) sold = qty;
        if (sold == 0) revert FloorCapReached();
        gameItems.burn(msg.sender, item, sold);
        // forge-lint: disable-next-line(unsafe-typecast) bounded by FLOOR_CAP_PER_DAY
        b.floorToday += uint32(unit * sold);
        gameItems.mint(msg.sender, MARKS_ID, unit * sold);
        emit NpcTrade(id, item, sold, false, unit * sold);
    }

    /// @notice Pim's cart: 3 decor picked by week from the stock, 2.5 × E Marks each, one of each per week.
    function pimBuy(uint16 item) external whenNotPaused {
        uint32 id = _charId();
        uint16[PIM_PER_WEEK] memory offer = pimOffer();
        uint256 k;
        while (k < PIM_PER_WEEK && offer[k] != item) ++k;
        if (k == PIM_PER_WEEK || item == 0) revert NotOffered(item);
        Buyer storage b = _buyers[id];
        uint32 week = uint32(block.timestamp / 7 days);
        if (b.pimWeek != week) (b.pimWeek, b.pimBought) = (week, 0);
        if (b.pimBought & (1 << k) != 0) revert NotOffered(item);
        b.pimBought |= uint8(1 << k);
        uint256 price = uint256(itemRegistry.item(item).energyMilli) * PIM_PRICE_BPS / 10_000;
        gameItems.burn(msg.sender, MARKS_ID, price);
        gameItems.mint(msg.sender, item, 1);
        emit PimSale(id, item, price);
    }

    /// @notice Event shop: the running event's limited decor for its own Festival Tickets. Tickets of past events
    ///         buy nothing, which is how they lapse without touching anyone's balance.
    function eventShopBuy() external whenNotPaused {
        uint32 id = _charId();
        (uint16 evId, EconomyConfig.EventDef memory ev) = config.activeEvent();
        if (evId == 0) revert NoEvent();
        gameItems.burn(msg.sender, ev.ticketItem, ev.shopPrice);
        gameItems.mint(msg.sender, ev.shopDecor, 1);
        emit EventShopSale(id, evId, ev.shopDecor, ev.shopPrice);
    }

    /// @notice What a Keeper already used today and this week: milli-Marks the collector paid today (of
    ///         FLOOR_CAP_PER_DAY), and which of this week's Pim offers they bought (bit k = pimOffer()[k]).
    function buyerOf(uint32 id) external view returns (uint256 soldToday, uint8 pimBought) {
        Buyer storage b = _buyers[id];
        soldToday = b.floorDay == uint32(block.timestamp / 1 days) ? b.floorToday : 0;
        pimBought = b.pimWeek == uint32(block.timestamp / 7 days) ? b.pimBought : 0;
    }

    /// @notice This week's 3 decor, the same for every Keeper.
    function pimOffer() public view returns (uint16[PIM_PER_WEEK] memory offer) {
        uint256 n = _pimStock.length;
        if (n < PIM_PER_WEEK) return offer;
        uint256 seed = uint256(keccak256(abi.encode("pim", block.timestamp / 7 days)));
        uint256 taken;
        for (uint256 k; k < PIM_PER_WEEK; ++k) {
            uint256 j = (seed >> (k * 16)) % (n - k);
            for (uint256 i; i < n; ++i) {
                if (taken & (1 << i) != 0) continue;
                if (j == 0) {
                    (offer[k], taken) = (_pimStock[i], taken | (1 << i));
                    break;
                }
                --j;
            }
        }
    }

    function pause(bool paused_) external onlyRole(GUARDIAN_ROLE) {
        if (paused_) _pause();
        else _unpause();
    }

    function _charId() private view returns (uint32 id) {
        id = characters.charOf(msg.sender);
        if (id == 0) revert NoCharacter();
    }

    function _authorizeUpgrade(address) internal override onlyRole(DEFAULT_ADMIN_ROLE) {}
}
