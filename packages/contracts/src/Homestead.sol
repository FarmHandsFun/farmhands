// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {CharacterRegistry} from "./CharacterRegistry.sol";
import {EconomyConfig} from "./EconomyConfig.sol";
import {GameActions} from "./GameActions.sol";
import {IGameItems} from "./interfaces/IGameItems.sol";
import {IItemRegistry} from "./interfaces/IItemRegistry.sol";

interface IStorage {
    function stash(address owner, uint16 id, uint256 amount) external;
    function unstash(address owner, uint16 id, uint256 amount) external;
    function storedOf(address account, uint256 id) external view returns (uint256);
}

/// @title Homestead
/// @notice The farm itself: storage, work slot and Pack upgrades, decor and Charm, profession switch
///         (ECONOMY §4, §12; TECHSPEC §7). UUPS behind the timelock. Capacity and Charm are written to GameActions
///         through its MODULE_ROLE hooks, so work and Ember always read one source.
contract Homestead is Initializable, AccessControlUpgradeable, PausableUpgradeable, UUPSUpgradeable {
    bytes32 public constant GUARDIAN_ROLE = keccak256("GUARDIAN_ROLE");
    bytes32 public constant PROJECT_ROLE = keccak256("PROJECT_ROLE"); // Gold contributor rewards

    uint16 public constant MARKS_ID = 1;
    uint256 public constant STORAGE_EMBER = 1_000; // −1 Ember per storage trip
    uint256 public constant STOREHOUSE_SLOTS = 16; // Valley Storehouse (Grand Barn)
    uint256 public constant GOLD_STORAGE = 8;
    uint256 public constant DECOR_BASE = 8; // decor plots, +4 per work slot upgrade, at most 20
    uint256 public constant DECOR_PER_UPGRADE = 4;
    uint256 public constant DECOR_MAX = 20;
    uint256 public constant REMOVE_FEE = 10_000; // milli-Marks to take decor back
    uint256 public constant SWITCH_FEE = 500_000; // milli-Marks to change profession
    uint8 public constant START_SLOTS = 6;

    CharacterRegistry public immutable characters;
    IGameItems public immutable gameItems;
    IItemRegistry public immutable itemRegistry;
    EconomyConfig public immutable config;
    GameActions public immutable game;

    struct Upgrade {
        uint8 to; // work slots after it, or Pack tier capacity for Pack upgrades (informational)
        uint8 rank; // Farm Rank needed (work slots only)
        uint64 milliMarks;
        uint16[2] items;
        uint16[2] qty;
    }

    struct Farm {
        uint8 workTier; // work slot upgrades bought
        uint8 packTier;
        uint8 goldSlots; // one per Restoration Project finished at Gold
        bool goldStorage;
        uint16 charm;
        uint16 storageUsed; // storage slots in use
        uint16 storageBonus; // from placed decor (Crates)
    }

    Upgrade[] private _workUpgrades;
    Upgrade[] private _packUpgrades;
    mapping(uint32 => Farm) private _farms;
    mapping(uint32 => uint16[DECOR_MAX]) private _decor; // plot => item

    event Stored(uint32 indexed charId, uint16 indexed item, int256 delta);
    event FarmUpgraded(uint32 indexed charId, bool workSlots, uint8 tier); // not "Upgraded": that name is the proxy's implementation change
    event DecorPlaced(uint32 indexed charId, uint8 plot, uint16 indexed item, uint256 fee);
    event DecorRemoved(uint32 indexed charId, uint8 plot, uint16 indexed item);
    event GoldRewarded(uint32 indexed charId, uint8 goldSlots);

    error NoCharacter();
    error BadAmount();
    error StorageFull();
    error NoUpgrade();
    error RankTooLow(uint8 need);
    error BadPlot(uint8 plot);
    error NotDecor(uint16 item);
    error TooManyPlaced(uint16 item);
    error StorageInUse();

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor(CharacterRegistry characters_, IGameItems gameItems_, IItemRegistry itemRegistry_, EconomyConfig config_, GameActions game_) {
        characters = characters_;
        gameItems = gameItems_;
        itemRegistry = itemRegistry_;
        config = config_;
        game = game_;
        _disableInitializers();
    }

    /// @param work, pack upgrade tables from unlocks.json, in order
    function initialize(address admin, address guardian, Upgrade[] calldata work, Upgrade[] calldata pack) external initializer {
        __AccessControl_init();
        __Pausable_init();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(GUARDIAN_ROLE, guardian);
        for (uint256 i; i < work.length; ++i) {
            _workUpgrades.push(work[i]);
        }
        for (uint256 i; i < pack.length; ++i) {
            _packUpgrades.push(pack[i]);
        }
    }

    // ================================================================== storage

    /// @notice Pack → storage for several items in one trip (−1 Ember). Reverts if it doesn't all fit.
    function stash(uint16[] calldata items, uint256[] calldata qtys) external whenNotPaused {
        uint32 id = _trip(items.length, qtys.length);
        Farm storage f = _farms[id];
        uint256 used = f.storageUsed;
        for (uint256 i; i < items.length; ++i) {
            used = used + _slotsAfter(items[i], qtys[i], true) - _slotsAfter(items[i], 0, true);
            IStorage(address(gameItems)).stash(msg.sender, items[i], qtys[i]);
            // forge-lint: disable-next-line(unsafe-typecast) item counts, far below 2^255
            emit Stored(id, items[i], int256(qtys[i]));
        }
        if (used > storageCapacity(id)) revert StorageFull();
        // forge-lint: disable-next-line(unsafe-typecast) bounded by storageCapacity
        f.storageUsed = uint16(used);
    }

    /// @notice Storage → Pack (−1 Ember). Incoming items are never refused, even over Pack capacity.
    function unstash(uint16[] calldata items, uint256[] calldata qtys) external whenNotPaused {
        uint32 id = _trip(items.length, qtys.length);
        Farm storage f = _farms[id];
        uint256 used = f.storageUsed;
        for (uint256 i; i < items.length; ++i) {
            used = used + _slotsAfter(items[i], qtys[i], false) - _slotsAfter(items[i], 0, false);
            IStorage(address(gameItems)).unstash(msg.sender, items[i], qtys[i]);
            // forge-lint: disable-next-line(unsafe-typecast) item counts, far below 2^255
            emit Stored(id, items[i], -int256(qtys[i]));
        }
        // forge-lint: disable-next-line(unsafe-typecast) only shrinks
        f.storageUsed = uint16(used);
    }

    function storageCapacity(uint32 id) public view returns (uint256) {
        Farm storage f = _farms[id];
        return f.storageBonus + (f.goldStorage ? GOLD_STORAGE : 0)
            + (game.effects() & game.EFFECT_STOREHOUSE() != 0 ? STOREHOUSE_SLOTS : 0);
    }

    // ================================================================== upgrades & profession

    function upgradeSlots() external whenNotPaused {
        uint32 id = _charId();
        Farm storage f = _farms[id];
        if (f.workTier >= _workUpgrades.length) revert NoUpgrade();
        Upgrade memory u = _workUpgrades[f.workTier];
        if (characters.farmRank(id) < u.rank) revert RankTooLow(u.rank);
        _pay(u);
        ++f.workTier;
        _syncCapacity(id, f);
        emit FarmUpgraded(id, true, f.workTier);
    }

    function upgradePack() external whenNotPaused {
        uint32 id = _charId();
        Farm storage f = _farms[id];
        if (f.packTier >= _packUpgrades.length) revert NoUpgrade();
        _pay(_packUpgrades[f.packTier]);
        ++f.packTier;
        _syncCapacity(id, f);
        emit FarmUpgraded(id, false, f.packTier);
    }

    /// @notice 500 Marks. Every profession keeps its XP; crops already growing still come in.
    function switchProfession(uint8 profession) external whenNotPaused {
        uint32 id = _charId();
        // GameActions, QuestBook, QuestBoard and Board are sized for 3 professions: a 4th waits for their upgrades
        // even once the registry opens it. Remove this check only after all four, or a Keeper pays 500 Marks for a
        // profession that can't work or quest.
        if (profession == 0 || profession > 3 || characters.professionOf(id) == profession) revert BadAmount();
        gameItems.burn(msg.sender, MARKS_ID, SWITCH_FEE);
        characters.setProfession(id, profession);
    }

    // ================================================================== decor

    /// @notice Places decor (or a T3 showpiece) from the Pack on a plot, for 30% of its E in Marks × sink scale.
    function placeDecor(uint16 item, uint8 plot) external whenNotPaused {
        uint32 id = _charId();
        if (plot >= decorPlots(id) || _decor[id][plot] != 0) revert BadPlot(plot);
        IItemRegistry.Details memory d = itemRegistry.details(item);
        if (d.charm == 0) revert NotDecor(item);
        if (d.maxPlaced != 0 && _placedCount(id, item) >= d.maxPlaced) revert TooManyPlaced(item);
        uint256 fee = uint256(itemRegistry.item(item).energyMilli) * config.decorFeeBps() / 10_000;
        gameItems.burn(msg.sender, MARKS_ID, fee);
        gameItems.burn(msg.sender, item, 1);
        _decor[id][plot] = item;
        Farm storage f = _farms[id];
        f.charm += d.charm;
        f.storageBonus += d.storageSlots;
        game.setCharm(id, f.charm);
        emit DecorPlaced(id, plot, item, fee);
    }

    /// @notice Takes decor back into the Pack for 10 Marks. A Crate can't leave while storage needs its slots.
    function removeDecor(uint8 plot) external whenNotPaused {
        uint32 id = _charId();
        uint16 item = plot < DECOR_MAX ? _decor[id][plot] : 0;
        if (item == 0) revert BadPlot(plot);
        IItemRegistry.Details memory d = itemRegistry.details(item);
        Farm storage f = _farms[id];
        f.charm -= d.charm;
        f.storageBonus -= d.storageSlots;
        if (f.storageUsed > storageCapacity(id)) revert StorageInUse();
        delete _decor[id][plot];
        gameItems.burn(msg.sender, MARKS_ID, REMOVE_FEE);
        gameItems.mint(msg.sender, item, 1);
        game.setCharm(id, f.charm);
        emit DecorRemoved(id, plot, item);
    }

    function decorPlots(uint32 id) public view returns (uint256) {
        uint256 n = DECOR_BASE + DECOR_PER_UPGRADE * _farms[id].workTier;
        return n > DECOR_MAX ? DECOR_MAX : n;
    }

    // ================================================================== ProjectBoard, guardian, views

    /// @notice Gold contributor of a finished project: +1 permanent work slot and +8 storage.
    function grantGold(uint32 id) external onlyRole(PROJECT_ROLE) {
        Farm storage f = _farms[id];
        ++f.goldSlots;
        f.goldStorage = true;
        _syncCapacity(id, f);
        emit GoldRewarded(id, f.goldSlots);
    }

    function pause(bool paused_) external onlyRole(GUARDIAN_ROLE) {
        if (paused_) _pause();
        else _unpause();
    }

    function farm(uint32 id) external view returns (Farm memory) {
        return _farms[id];
    }

    function decorAt(uint32 id) external view returns (uint16[DECOR_MAX] memory) {
        return _decor[id];
    }

    function workUpgrade(uint256 i) external view returns (Upgrade memory) {
        return _workUpgrades[i];
    }

    function packUpgrade(uint256 i) external view returns (Upgrade memory) {
        return _packUpgrades[i];
    }

    // ================================================================== internals

    function _trip(uint256 a, uint256 b) private returns (uint32 id) {
        if (a == 0 || a != b) revert BadAmount();
        id = _charId();
        game.spendEmber(id, STORAGE_EMBER);
    }

    /// @dev Storage slots item `id` would use after moving `qty` in (or out).
    function _slotsAfter(uint16 item, uint256 qty, bool into) private view returns (uint256) {
        uint256 stack = itemRegistry.item(item).stack;
        if (stack == 0) return 0;
        uint256 have = IStorage(address(gameItems)).storedOf(msg.sender, item);
        uint256 q = into ? have + qty : have - qty; // unstash beyond the balance reverts in GameItems anyway
        return (q + stack - 1) / stack;
    }

    function _pay(Upgrade memory u) private {
        gameItems.burn(msg.sender, MARKS_ID, u.milliMarks);
        for (uint256 k; k < 2; ++k) {
            if (u.items[k] != 0) gameItems.burn(msg.sender, u.items[k], u.qty[k]);
        }
    }

    function _syncCapacity(uint32 id, Farm storage f) private {
        uint256 slots = (f.workTier == 0 ? START_SLOTS : _workUpgrades[f.workTier - 1].to) + f.goldSlots;
        uint256 max = game.MAX_SLOTS(); // a Gold reward past the cap must not block ProjectBoard's payout
        // forge-lint: disable-next-line(unsafe-typecast) capped at MAX_SLOTS (24)
        game.setCapacity(id, uint8(slots < max ? slots : max), f.packTier);
    }

    function _placedCount(uint32 id, uint16 item) private view returns (uint256 n) {
        for (uint256 i; i < DECOR_MAX; ++i) {
            if (_decor[id][i] == item) ++n;
        }
    }

    function _charId() private view returns (uint32 id) {
        id = characters.charOf(msg.sender);
        if (id == 0) revert NoCharacter();
    }

    function _authorizeUpgrade(address) internal override onlyRole(DEFAULT_ADMIN_ROLE) {}
}
