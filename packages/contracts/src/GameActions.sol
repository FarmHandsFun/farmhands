// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {CharacterRegistry} from "./CharacterRegistry.sol";
import {IGameItems} from "./interfaces/IGameItems.sol";
import {EconomyConfig} from "./EconomyConfig.sol";
import {IItemRegistry} from "./interfaces/IItemRegistry.sol";

interface IDrops {
    function onCollect(uint32 id, address owner, uint8 profession, uint8 level, uint8 collects) external payable;
}

/// @title GameActions
/// @notice A farmhand's body and fields: claim, Ember, work slots, tools and food (TECHSPEC §7). UUPS behind the
///         48h timelock. Crafting (Workshop), orders (Board) and the farm (Homestead) are separate modules that
///         reach this state only through the MODULE_ROLE hooks below. Permanent progress lives in
///         CharacterRegistry and GameItems, never here.
/// @dev Contract and item addresses/ids are immutables of the implementation: the contracts they point to are
///      immutable themselves, and an upgrade redeploys the implementation with the same values.
contract GameActions is Initializable, AccessControlUpgradeable, PausableUpgradeable, UUPSUpgradeable {
    bytes32 public constant GUARDIAN_ROLE = keccak256("GUARDIAN_ROLE");
    bytes32 public constant PROJECT_ROLE = keccak256("PROJECT_ROLE"); // ProjectBoard: permanent valley effects
    bytes32 public constant MODULE_ROLE = keccak256("MODULE_ROLE"); // Workshop, Homestead: spend Ember, set capacity

    // ------------------------------------------------------------------ rules (ECONOMY §3–§4)
    uint16 public constant MARKS_ID = 1;
    uint32 public constant EMBER_MAX = 100_000; // milli-Ember
    uint32 public constant FOOD_CAP_PER_DAY = 45_000; // milli-Ember restored by food per UTC day
    uint32 public constant FIRST_CYCLE = 120; // a slot's very first cycle, so the tutorial fits in one session
    uint32 public constant GOLDEN_SEED_CYCLE = 1 days;
    uint16 public constant NO_TOOL_YIELD_BPS = 5_000; // missing or broken tool
    uint16 public constant HEARTH_BPS = 1_000; // +10% XP on the first work batch of the day
    uint16 public constant FRESH_EMBER_BPS = 5_000; // +50% XP while Farm Rank < median − 5
    uint8 public constant FRESH_EMBER_GAP = 5;
    uint16 public constant CHARM_BPS_PER_POINT = 10; // +1% Ember regen per 10 Charm
    uint16 public constant CHARM_CAP_BPS = 1_000; // … up to +10%
    uint16 public constant MAX_GATHER_BONUS_BPS = 5_000; // project bonuses add up to at most −50% time / +50% yield
    uint8 public constant START_SLOTS = 6;
    uint8 public constant MAX_SLOTS = 24; // 18 from upgrades + Gold contributor slots

    uint8 public constant COLLECT = 1;
    uint8 public constant START = 2;

    // permanent valley features switched on by ProjectBoard (numeric gather bonuses are data, see addGatherBonus)
    uint256 public constant EFFECT_WATER_POWER = 1 << 1; // Workshop: Old Mill output bonus
    uint256 public constant EFFECT_STOREHOUSE = 1 << 3; // Homestead: +16 storage
    uint256 public constant EFFECT_QUARTERMASTER = 1 << 4; // Board: daily bulk order

    uint8 public constant BONUS_PROF_CYCLE = 0; // key = profession: cycle time −bps (Grand Barn: Farmer −5%)
    uint8 public constant BONUS_REGION_CYCLE = 1; // key = region: cycle time −bps (Highland Road: Silverfell −15%)
    uint8 public constant BONUS_PROF_YIELD = 2; // key = profession: yield +bps

    /// @dev Gather yield bonus by profession level 1..50, bps, round(10⁴ × (1 + 0.5 × (1 − e^(−L/10)))).
    ///      Same formula as sim/farmsim/rules.py level_yield.
    bytes private constant LEVEL_YIELD =
        hex"28ec2a9a2c202d802ebf2fe030e531d132a73369341834b6354535c7363c36a73707375e37ac37f33834386e38a338d238fe3925394839683985399f39b739cc39e039f13a013a0f3a1c3a283a333a3c3a453a4d3a543a5b3a603a663a6b3a6f3a733a76";

    // ------------------------------------------------------------------ wiring (immutable, see @dev)
    CharacterRegistry public immutable characters;
    IGameItems public immutable gameItems;
    IItemRegistry public immutable itemRegistry;
    EconomyConfig public immutable config;
    IDrops public immutable drops;
    uint16 public immutable goldenSeed;
    uint16 public immutable goldenPumpkin;
    uint16 public immutable repairKit;
    uint16 public immutable starterFood;
    uint8 public immutable starterFoodQty;
    uint64 public immutable starterMilliMarks;
    uint16 private immutable _starterTool1; // Copper Hoe / Pickaxe / Axe
    uint16 private immutable _starterTool2;
    uint16 private immutable _starterTool3;

    // ------------------------------------------------------------------ state
    struct CharState {
        uint32 ember; // milli-Ember at emberAt
        uint40 emberAt;
        uint32 foodDay; // UTC day of foodToday
        uint32 foodToday; // milli-Ember restored by food that day
        uint32 hearthDay; // UTC day of the last Hearth bonus
        uint8 workSlots;
        uint8 packTier;
        uint16 charm;
        uint32 activeDay; // UTC day of the last work batch, for the active-player count
    }

    struct Slot {
        uint16 item;
        uint40 readyAt;
        uint32 yieldMilli; // snapshotted at START
        bool used; // first cycle already spent
    }

    struct Tool {
        uint16 item;
        uint16 durability;
        uint16 maxDurability;
    }

    struct WorkOp {
        uint8 slot;
        uint8 action; // COLLECT, START or both (3)
        uint16 item; // what to start
    }

    mapping(uint32 => CharState) private _chars;
    mapping(uint32 => Slot[MAX_SLOTS]) private _slots;
    mapping(uint32 => Tool[3]) private _tools; // index = profession − 1
    mapping(uint32 => mapping(uint16 => uint32)) public carryMilli; // fractional units owed per item
    uint256 public effects;
    mapping(uint8 => mapping(uint8 => uint16)) public gatherBonus; // kind => key => bps, only ever grows
    mapping(uint32 => uint32) public activeCount; // UTC day => characters that worked that day (A, TECHSPEC §7)

    // lifetime counters read by quests (TECHSPEC §9: tutorial steps read these without snapshots)
    mapping(uint32 => mapping(uint16 => uint32)) public gatherCount; // item => units gathered
    mapping(uint32 => mapping(uint16 => uint32)) public mealsEaten; // food item => items eaten

    // ------------------------------------------------------------------ events & errors
    // Gathered and Crafted carry E so the indexer can cap leaderboard credit by a character's own work (ECONOMY §12).
    event Started(uint32 indexed charId, uint8 slot, uint16 indexed item, uint40 readyAt, uint32 yieldMilli);
    event Gathered(uint32 indexed charId, uint16 indexed item, uint256 qty, uint256 energyMilli);
    event Ate(uint32 indexed charId, uint16 indexed item, uint256 qty, uint256 emberMilli);
    event ToolEquipped(uint32 indexed charId, uint8 profession, uint16 item, uint16 durability);
    event ToolRepaired(uint32 indexed charId, uint8 profession, uint16 durability, uint16 maxDurability);
    event ActionSkipped(uint32 indexed charId, uint8 slot, uint16 item); // not enough Ember: the rest of the batch still runs
    event EffectUnlocked(uint256 effect);
    event GatherBonusAdded(uint8 kind, uint8 key, uint16 bps);

    error NoCharacter();
    error BadSlot(uint8 slot);
    error SlotBusy(uint8 slot);
    error NotReady(uint8 slot);
    error CannotGather(uint16 item);
    error PackOverloaded();
    error NotEnoughEmber();
    error NotFood(uint16 item);
    error NothingToRestore();
    error NotATool(uint16 item);
    error NoTool(uint8 profession);
    error NotFarmer();
    error BadAmount();
    error UnexpectedValue();

    struct Deploy {
        CharacterRegistry characters;
        IGameItems gameItems;
        IItemRegistry itemRegistry;
        EconomyConfig config;
        IDrops drops;
        uint16 goldenSeed;
        uint16 goldenPumpkin;
        uint16 repairKit;
        uint16 starterFood;
        uint8 starterFoodQty;
        uint64 starterMilliMarks;
        uint16[3] starterTools;
    }

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor(Deploy memory d) {
        characters = d.characters;
        gameItems = d.gameItems;
        itemRegistry = d.itemRegistry;
        config = d.config;
        drops = d.drops;
        goldenSeed = d.goldenSeed;
        goldenPumpkin = d.goldenPumpkin;
        repairKit = d.repairKit;
        starterFood = d.starterFood;
        starterFoodQty = d.starterFoodQty;
        starterMilliMarks = d.starterMilliMarks;
        _starterTool1 = d.starterTools[0];
        _starterTool2 = d.starterTools[1];
        _starterTool3 = d.starterTools[2];
        _disableInitializers();
    }

    /// @param admin the timelock: upgrades and roles
    function initialize(address admin, address guardian) external initializer {
        __AccessControl_init();
        __Pausable_init();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(GUARDIAN_ROLE, guardian);
    }

    // ================================================================== claim

    /// @notice One farmhand per Agent ID holder. Starts with the profession's Copper tool equipped, a full Ember,
    ///         6 work slots and the starter kit.
    function claim(uint8 profession) external whenNotPaused returns (uint32 id) {
        id = characters.register(msg.sender, profession); // checks Agent ID, profession and one-per-address
        _chars[id] = CharState({
            ember: EMBER_MAX,
            emberAt: uint40(block.timestamp),
            foodDay: 0,
            foodToday: 0,
            hearthDay: 0,
            workSlots: START_SLOTS,
            packTier: 0,
            charm: 0,
            activeDay: 0
        });
        uint16 starter = profession == 1 ? _starterTool1 : profession == 2 ? _starterTool2 : _starterTool3;
        uint16 dur = itemRegistry.details(starter).durability;
        _tools[id][profession - 1] = Tool(starter, dur, dur);
        emit ToolEquipped(id, profession, starter, dur);
        gameItems.mint(msg.sender, starterFood, starterFoodQty);
        gameItems.mint(msg.sender, MARKS_ID, starterMilliMarks);
    }

    // ================================================================== work

    struct Ctx {
        uint32 id;
        uint8 prof;
        uint8 level;
        uint8 rank;
        uint16 eventGrowthBps;
        uint16 eventYieldBps;
        uint16[2] boostItems;
        uint16[2] boostBps;
    }

    /// @notice Collect and/or start work slots in one batch. Starting costs 2 × E Ember plus the seed, and XP
    ///         equals the Ember spent. A START without enough Ember is skipped (ActionSkipped), not reverted.
    ///         A batch that collects may send the VRF fee (router quote) for its rare-drop roll; any excess is
    ///         refunded, and without it the harvest still lands, just without a roll.
    function work(WorkOp[] calldata ops) external payable whenNotPaused {
        Ctx memory c = _ctx();
        CharState storage s = _chars[c.id];
        uint32 ember = _ember(s);
        uint256 xp;
        uint256 collected;
        for (uint256 i; i < ops.length; ++i) {
            WorkOp calldata op = ops[i];
            if (op.slot >= s.workSlots) revert BadSlot(op.slot);
            if (op.action & COLLECT != 0 && _collect(c.id, op.slot, op.action == COLLECT)) ++collected;
            if (op.action & START != 0) {
                uint32 cost = _start(c, op.slot, op.item, ember);
                if (cost == 0) emit ActionSkipped(c.id, op.slot, op.item);
                ember -= cost;
                xp += cost;
            }
        }
        s.ember = ember;
        s.emberAt = uint40(block.timestamp);
        uint32 today = _day();
        if (s.activeDay != today) {
            s.activeDay = today;
            ++activeCount[today];
        }
        if (xp != 0) {
            uint256 bonus = freshEmberBps(c.rank);
            if (s.hearthDay != today) {
                s.hearthDay = today;
                bonus += HEARTH_BPS;
            }
            _addXp(c.id, c.prof, xp, bonus);
        }
        // last: the drop roll may refund excess BNB to the caller
        // forge-lint: disable-next-line(unsafe-typecast) at most MAX_SLOTS collects
        if (collected != 0) drops.onCollect{value: msg.value}(c.id, msg.sender, c.prof, c.level, uint8(collected));
        else if (msg.value != 0) revert UnexpectedValue();
    }

    /// @notice Farmers only: a Golden Seed fills a slot for 24h and yields a Golden Pumpkin.
    function plantGoldenSeed(uint8 slot) external whenNotPaused {
        uint32 id = _charId();
        if (characters.professionOf(id) != 1) revert NotFarmer();
        if (slot >= _chars[id].workSlots) revert BadSlot(slot);
        Slot storage sl = _slots[id][slot];
        if (sl.item != 0) revert SlotBusy(slot);
        gameItems.burn(msg.sender, goldenSeed, 1);
        sl.item = goldenSeed;
        sl.readyAt = uint40(block.timestamp + GOLDEN_SEED_CYCLE);
        sl.yieldMilli = 1000;
        sl.used = true; // the 2-minute first cycle is spent, whatever grew first
        emit Started(id, slot, goldenSeed, sl.readyAt, 1000);
    }

    /// @param strict revert on an empty or growing slot (plain COLLECT); a combined op just moves on
    /// @return rolled true for a regular harvest, which earns a rare-drop roll
    function _collect(uint32 id, uint8 slot, bool strict) private returns (bool rolled) {
        Slot storage sl = _slots[id][slot];
        uint16 item = sl.item;
        if (item == 0 || sl.readyAt > block.timestamp) {
            if (strict) revert NotReady(slot);
            return false;
        }
        sl.item = 0;
        if (item == goldenSeed) {
            gameItems.mint(msg.sender, goldenPumpkin, 1);
            return false;
        }
        rolled = true;
        uint256 total = uint256(sl.yieldMilli) + carryMilli[id][item];
        uint256 whole = total / 1000;
        // forge-lint: disable-next-line(unsafe-typecast) remainder of a division by 1000
        carryMilli[id][item] = uint32(total % 1000);
        if (whole == 0) return true;
        gameItems.mint(msg.sender, item, whole);
        // forge-lint: disable-next-line(unsafe-typecast) one collect yields at most a few dozen units
        gatherCount[id][item] += uint32(whole);
        emit Gathered(id, item, whole, whole * itemRegistry.item(item).energyMilli);
    }

    /// @return cost milli-Ember spent, 0 when skipped for lack of Ember
    function _start(Ctx memory c, uint8 slot, uint16 item, uint32 ember) private returns (uint32 cost) {
        Slot storage sl = _slots[c.id][slot];
        if (sl.item != 0) revert SlotBusy(slot);
        IItemRegistry.Item memory it = itemRegistry.item(item);
        IItemRegistry.Details memory d = itemRegistry.details(item);
        if (it.class != IItemRegistry.ItemClass.T0 || it.profession != c.prof) revert CannotGather(item);
        if ((d.unlockKind == 1 && c.level < d.unlockValue) || (d.unlockKind == 2 && c.rank < d.unlockValue)) {
            revert CannotGather(item);
        }
        if (overloaded(c.id, msg.sender)) revert PackOverloaded();
        cost = uint32(it.energyMilli * 2);
        if (cost > ember) return 0;
        if (d.seedMilliMarks != 0) gameItems.burn(msg.sender, MARKS_ID, config.seedCost(d.seedMilliMarks));

        uint256 y = 2000 * uint256(_toolYield(c.id, c.prof)) * _levelYield(c.level) / 1e8;
        y = y * c.eventYieldBps / 10_000 * (10_000 + gatherBonus[BONUS_PROF_YIELD][c.prof]) / 10_000;
        for (uint256 k; k < 2; ++k) {
            if (c.boostItems[k] == item) y = y * c.boostBps[k] / 10_000;
        }
        uint256 cycle = FIRST_CYCLE;
        if (sl.used) {
            cycle = uint256(d.cycleSec) * c.eventGrowthBps / 10_000;
            cycle = cycle * (10_000 - gatherBonus[BONUS_PROF_CYCLE][c.prof]) / 10_000;
            cycle = cycle * (10_000 - gatherBonus[BONUS_REGION_CYCLE][d.region]) / 10_000;
        }
        sl.item = item;
        sl.readyAt = uint40(block.timestamp + cycle);
        // forge-lint: disable-next-line(unsafe-typecast) at most 2000 × 1.6 × 1.5 × 1.5 × 1.5 milli-units
        sl.yieldMilli = uint32(y);
        sl.used = true;
        emit Started(c.id, slot, item, sl.readyAt, sl.yieldMilli);
    }

    function _toolYield(uint32 id, uint8 prof) private returns (uint256) {
        Tool storage t = _tools[id][prof - 1];
        if (t.item == 0 || t.durability == 0) return NO_TOOL_YIELD_BPS;
        --t.durability;
        return itemRegistry.details(t.item).yieldBps;
    }

    // ================================================================== craft & eat

    /// @notice Eats up to `qty` of a food. Each restores E × restoreBps (event bonus applies), within the 45 Ember
    ///         daily food cap and the Ember maximum. Stops early instead of wasting food.
    function eat(uint16 item, uint16 qty) external whenNotPaused {
        uint32 id = _charId();
        if (qty == 0) revert BadAmount();
        uint16 restoreBps = itemRegistry.details(item).restoreBps;
        if (restoreBps == 0) revert NotFood(item);
        (,, uint16 foodBps,,) = config.eventEffects(1);
        uint256 each = uint256(itemRegistry.item(item).energyMilli) * restoreBps * foodBps / 1e8;

        CharState storage s = _chars[id];
        uint32 today = _day();
        if (s.foodDay != today) (s.foodDay, s.foodToday) = (today, 0);
        uint256 ember = _ember(s);
        uint256 gained;
        uint256 eaten;
        while (eaten < qty) {
            uint256 room = _min(FOOD_CAP_PER_DAY - s.foodToday - gained, EMBER_MAX - ember - gained);
            if (room == 0) break;
            gained += _min(each, room);
            ++eaten;
        }
        if (eaten == 0) revert NothingToRestore();
        gameItems.burn(msg.sender, item, eaten);
        // forge-lint: disable-next-line(unsafe-typecast) bounded by EMBER_MAX and FOOD_CAP_PER_DAY
        s.ember = uint32(ember + gained);
        s.emberAt = uint40(block.timestamp);
        // forge-lint: disable-next-line(unsafe-typecast) bounded by FOOD_CAP_PER_DAY
        s.foodToday += uint32(gained);
        // forge-lint: disable-next-line(unsafe-typecast) eaten ≤ qty (uint16)
        mealsEaten[id][item] += uint32(eaten);
        emit Ate(id, item, eaten, gained);
    }

    // ================================================================== tools & items

    /// @notice Burns the tool item and puts it in its profession's tool slot. The tool it replaces is lost.
    function equip(uint16 item) external whenNotPaused {
        uint32 id = _charId();
        IItemRegistry.Details memory d = itemRegistry.details(item);
        if (d.yieldBps == 0) revert NotATool(item);
        uint8 prof = itemRegistry.item(item).profession;
        gameItems.burn(msg.sender, item, 1);
        _tools[id][prof - 1] = Tool(item, d.durability, d.durability);
        emit ToolEquipped(id, prof, item, d.durability);
    }

    /// @notice Repair Kits (per the tool's tier) + the repair fee: +kit durability, and the maximum wears 10%.
    function repair(uint8 profession) external whenNotPaused {
        uint32 id = _charId();
        if (profession == 0 || profession > 3) revert NoTool(profession);
        Tool storage t = _tools[id][profession - 1];
        if (t.item == 0) revert NoTool(profession);
        gameItems.burn(msg.sender, repairKit, itemRegistry.details(t.item).repairKits);
        gameItems.burn(msg.sender, MARKS_ID, config.repairFee());
        t.maxDurability = t.maxDurability * 9 / 10;
        t.durability = uint16(_min(t.maxDurability, uint256(t.durability) + itemRegistry.details(repairKit).durability));
        emit ToolRepaired(id, profession, t.durability, t.maxDurability);
    }

    // ================================================================== ProjectBoard, guardian

    /// @notice Permanent valley features from finished Restoration Projects. Can only be switched on.
    function unlockEffect(uint256 effect) external onlyRole(PROJECT_ROLE) {
        effects |= effect;
        emit EffectUnlocked(effect);
    }

    /// @notice A permanent numeric gather bonus from a finished project, as data: new projects never need a new
    ///         GameActions. Bonuses of one kind and key add up and stop at 50%; past it they are clamped, never
    ///         reverted, so a project's last donation can always complete it.
    function addGatherBonus(uint8 kind, uint8 key, uint16 bps) external onlyRole(PROJECT_ROLE) {
        if (kind > BONUS_PROF_YIELD) revert BadAmount();
        uint256 total = uint256(gatherBonus[kind][key]) + bps;
        if (total > MAX_GATHER_BONUS_BPS) total = MAX_GATHER_BONUS_BPS;
        // forge-lint: disable-next-line(unsafe-typecast) ≤ MAX_GATHER_BONUS_BPS
        gatherBonus[kind][key] = uint16(total);
        emit GatherBonusAdded(kind, key, bps);
    }

    /// @notice Modules spend Ember for their actions (crafting, moving items to storage). Reverts when short.
    function spendEmber(uint32 id, uint256 amount) external onlyRole(MODULE_ROLE) whenNotPaused {
        CharState storage s = _chars[id];
        uint32 e = _ember(s);
        if (amount > e) revert NotEnoughEmber();
        // forge-lint: disable-next-line(unsafe-typecast) amount ≤ e ≤ EMBER_MAX
        s.ember = e - uint32(amount);
        s.emberAt = uint40(block.timestamp);
    }

    /// @notice Homestead: work slot and Pack upgrades. Capacity only ever grows.
    function setCapacity(uint32 id, uint8 workSlots, uint8 packTier) external onlyRole(MODULE_ROLE) {
        CharState storage s = _chars[id];
        if (workSlots < s.workSlots || workSlots > MAX_SLOTS || packTier < s.packTier || packTier > 3) revert BadAmount();
        (s.workSlots, s.packTier) = (workSlots, packTier);
    }

    /// @notice Homestead: Charm of placed decor. Ember is settled first so the new regen rate starts now.
    function setCharm(uint32 id, uint16 charm) external onlyRole(MODULE_ROLE) {
        CharState storage s = _chars[id];
        (s.ember, s.emberAt, s.charm) = (_ember(s), uint40(block.timestamp), charm);
    }

    function pause(bool paused_) external onlyRole(GUARDIAN_ROLE) {
        if (paused_) _pause();
        else _unpause();
    }

    // ================================================================== views

    function emberOf(uint32 id) external view returns (uint32) {
        return _ember(_chars[id]);
    }

    function charState(uint32 id) external view returns (CharState memory) {
        return _chars[id];
    }

    function slotOf(uint32 id, uint8 i) external view returns (Slot memory) {
        return _slots[id][i];
    }

    function toolOf(uint32 id, uint8 profession) external view returns (Tool memory) {
        return _tools[id][profession - 1];
    }

    /// @notice Active characters over the last 24h, in milli-heads: today + yesterday × the share of today
    ///         still to come, at least 1 (same blend as the simulation).
    function activeNow() external view returns (uint256) {
        uint256 today = block.timestamp / 1 days;
        uint256 left = 1 days - block.timestamp % 1 days;
        uint256 a = uint256(activeCount[uint32(today)]) * 1000 + uint256(activeCount[uint32(today - 1)]) * 1000 * left / 1 days;
        return a < 1000 ? 1000 : a;
    }

    /// @notice True when the Pack holds more slots than its tier allows: no new work or crafting until it's lighter.
    function overloaded(uint32 id, address owner) public view returns (bool) {
        return gameItems.slotsUsed(owner) > packCapacity(_chars[id].packTier);
    }

    /// @notice Pack slots by tier: 16, 20, 24, 32 (ECONOMY §4).
    function packCapacity(uint8 tier) public pure returns (uint256) {
        return tier == 0 ? 16 : tier == 1 ? 20 : tier == 2 ? 24 : 32;
    }

    // ================================================================== internals

    function _charId() private view returns (uint32 id) {
        id = characters.charOf(msg.sender);
        if (id == 0) revert NoCharacter();
    }

    function _ctx() private view returns (Ctx memory c) {
        c.id = _charId();
        c.prof = characters.professionOf(c.id);
        c.level = characters.profLevel(c.id, c.prof);
        c.rank = characters.farmRank(c.id);
        (c.eventGrowthBps, c.eventYieldBps,, c.boostItems, c.boostBps) = config.eventEffects(c.prof);
    }

    function _ember(CharState storage s) private view returns (uint32) {
        uint256 charmBps = _min(uint256(s.charm) * CHARM_BPS_PER_POINT, CHARM_CAP_BPS);
        uint256 regen = (block.timestamp - s.emberAt) * EMBER_MAX * (10_000 + charmBps) / (1 days * 10_000);
        // forge-lint: disable-next-line(unsafe-typecast) capped at EMBER_MAX
        return uint32(_min(EMBER_MAX, s.ember + regen));
    }

    /// @notice Fresh Ember: +50% XP while Farm Rank < valley median − 5. Shared by every module that grants XP.
    function freshEmberBps(uint8 rank) public view returns (uint256) {
        uint256 median = config.param(EconomyConfig.Param.MEDIAN_RANK);
        return rank + FRESH_EMBER_GAP < median ? FRESH_EMBER_BPS : 0;
    }

    /// @dev Profession XP also counts toward Farm Rank (ECONOMY §4).
    function _addXp(uint32 id, uint8 prof, uint256 milliXp, uint256 bonusBps) private {
        uint64 xp = _u64(milliXp * (10_000 + bonusBps) / 10_000);
        characters.addProfXp(id, prof, xp);
        characters.addFarmXp(id, xp);
    }

    function _levelYield(uint8 level) private pure returns (uint256 v) {
        bytes memory t = LEVEL_YIELD;
        uint256 offset = (uint256(level) - 1) * 2;
        assembly ("memory-safe") {
            v := shr(240, mload(add(add(t, 32), offset)))
        }
    }

    function _day() private view returns (uint32) {
        // forge-lint: disable-next-line(unsafe-typecast) day count fits uint32 for 11 million years
        return uint32(block.timestamp / 1 days);
    }

    function _min(uint256 a, uint256 b) private pure returns (uint256) {
        return a < b ? a : b;
    }

    function _u64(uint256 v) private pure returns (uint64) {
        // forge-lint: disable-next-line(unsafe-typecast) XP per call is far below 2^64
        return uint64(v);
    }

    function _authorizeUpgrade(address) internal override onlyRole(DEFAULT_ADMIN_ROLE) {}
}
