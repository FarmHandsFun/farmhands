// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {RecipeBook} from "./RecipeBook.sol";
import {IItemRegistry} from "./interfaces/IItemRegistry.sol";

// Quest and step kinds, shared with QuestBoard (file-level so both read one source).
uint8 constant TUTORIAL = 0;
uint8 constant MAIN = 1;
uint8 constant BOUNTY = 2;
uint8 constant ERRAND = 3;
uint8 constant CHAIN = 4;
uint8 constant GATHER = 0;
uint8 constant CRAFT = 1;
uint8 constant DELIVER = 2;
uint8 constant CONTRIBUTE = 3; // ref = project index, or 255 = the project open at accept
uint8 constant VISIT = 4;
uint8 constant EAT = 5;
uint8 constant ORDER_DELIVER = 6;
uint8 constant MARKET_SELL = 7;
uint8 constant MARKET_BUY = 8;

/// @title QuestBook
/// @notice What quests exist (GDD §5, TECHSPEC §9): catalog content (tutorial, Founders' Path, fallback
///         quests) and the Mayor's errands, chains and bounties, inside fences. Append-only; QuestBoard plays them.
/// @dev The fences on AI content: no fixed Marks or XP, no items or badges, only quest-sourced recipes,
///      factor ≤ 1.2, a duration of at most 14 days, and Σ E of requirements ≤ 400E (errand) / 1,600E (chain).
contract QuestBook is Initializable, AccessControlUpgradeable, UUPSUpgradeable {
    bytes32 public constant CATALOG_ROLE = keccak256("CATALOG_ROLE");
    bytes32 public constant QUEST_ROLE = keccak256("QUEST_ROLE"); // Mayor

    uint256 public constant MAX_STEPS = 5;
    uint256 public constant ERRAND_MAX_E = 400_000; // milli-E
    uint256 public constant CHAIN_MAX_E = 1_600_000;
    uint256 public constant FACTOR_MAX_BPS = 12_000;
    uint256 public constant MAX_DURATION = 14 days;
    uint256 public constant ERRAND_OFFERS = 2;
    // ceilings on what catalog content may pay (about 2× the largest reward in today's catalog)
    uint256 public constant CATALOG_MAX_MARKS = 200_000; // milli-Marks
    uint32 public constant CATALOG_MAX_XP = 1_000;
    uint256 public constant CATALOG_MAX_ITEM_E = 150_000; // milli-E of reward items, plain classes only

    IItemRegistry public immutable itemRegistry;
    RecipeBook public immutable recipes;

    struct Step {
        uint8 kind;
        uint16[3] ref; // per profession (Farmer, Miner, Woodcutter): item, recipe, project or NPC
        uint32[3] qty; // units, or whole E for CONTRIBUTE
    }

    struct Quest {
        uint8 kind;
        uint8 minRank;
        uint8 week; // BOUNTY: open until chapterStart + week × 7 days (0 = use validUntil)
        uint16 prereq; // quest that must be done first, 0 = none
        uint16 factorBps; // formula reward: Marks = Σ E × factor (0 = fixed rewards)
        uint32 xp; // fixed rewards: whole XP and milli-Marks
        uint64 marksMilli;
        uint16[2] rewardItems;
        uint16[2] rewardQty;
        uint16 rewardRecipe;
        uint16 badge;
        uint32 durationSec; // time to finish after accepting, 0 = no limit
        uint40 validUntil; // last moment it can be accepted, 0 = always
        bytes32 contentHash; // title and dialogue live off-chain
    }

    Quest[] private _quests; // id = index + 1
    mapping(uint16 => Step[]) private _steps;
    mapping(uint32 => uint16[]) private _errandPool; // UTC day => quest ids
    uint16[] private _fallbackErrands; // offered on days the Mayor published nothing

    event QuestCreated(uint16 indexed questId, uint8 kind, bytes32 contentHash);
    event ErrandPoolPublished(uint32 indexed day, uint16[] questIds);

    error BadQuest();

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor(IItemRegistry itemRegistry_, RecipeBook recipes_) {
        itemRegistry = itemRegistry_;
        recipes = recipes_;
        _disableInitializers();
    }

    function initialize(address admin, address catalogAdmin, address mayor) external initializer {
        __AccessControl_init();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(CATALOG_ROLE, catalogAdmin);
        _grantRole(QUEST_ROLE, mayor);
    }

    /// @notice Catalog content: any kind, with fixed rewards under hard ceilings (tutorial, Founders' Path,
    ///         fallback quests). Reward items must be plain goods: no rare finds, tools or scrolls.
    function addCatalogQuest(Quest calldata q, Step[] calldata s) external onlyRole(CATALOG_ROLE) returns (uint16) {
        if (q.marksMilli > CATALOG_MAX_MARKS || q.xp > CATALOG_MAX_XP || q.factorBps > FACTOR_MAX_BPS) revert BadQuest();
        // errands repeat daily: only the formula, which the weekly quest budget caps, may pay for them
        if (q.kind == ERRAND && (q.factorBps == 0 || q.marksMilli != 0 || q.xp != 0 || q.rewardItems[0] != 0 || q.rewardItems[1] != 0)) {
            revert BadQuest();
        }
        uint256 e;
        for (uint256 k; k < 2; ++k) {
            if (q.rewardItems[k] != 0) e += itemRegistry.rewardE(q.rewardItems[k], q.rewardQty[k]);
        }
        if (e > CATALOG_MAX_ITEM_E) revert BadQuest();
        return _add(q, s);
    }

    /// @notice The Mayor's content: bounties, errands and chains, rewarded by the formula only.
    function createQuest(Quest calldata q, Step[] calldata s) external onlyRole(QUEST_ROLE) returns (uint16) {
        if (q.kind < BOUNTY || q.marksMilli != 0 || q.xp != 0 || q.badge != 0) revert BadQuest();
        if (q.factorBps == 0 || q.factorBps > FACTOR_MAX_BPS || q.rewardItems[0] != 0 || q.rewardItems[1] != 0) revert BadQuest();
        if (q.kind != BOUNTY && (q.durationSec == 0 || q.durationSec > MAX_DURATION)) revert BadQuest();
        if (q.rewardRecipe != 0 && recipes.recipe(q.rewardRecipe).source != RecipeBook.Source.QUEST) revert BadQuest();
        uint256 e = requirementE(s, 1);
        if ((q.kind == ERRAND && e > ERRAND_MAX_E) || (q.kind == CHAIN && e > CHAIN_MAX_E)) revert BadQuest();
        return _add(q, s);
    }

    /// @notice Today's (or a later day's) errand pool, once per day.
    function publishErrandPool(uint32 day, uint16[] calldata questIds) external onlyRole(QUEST_ROLE) {
        if (day < block.timestamp / 1 days || _errandPool[day].length != 0) revert BadQuest();
        for (uint256 i; i < questIds.length; ++i) {
            if (quest(questIds[i]).kind != ERRAND) revert BadQuest();
        }
        _errandPool[day] = questIds;
        emit ErrandPoolPublished(day, questIds);
    }

    function addFallbackErrands(uint16[] calldata questIds) external onlyRole(CATALOG_ROLE) {
        for (uint256 i; i < questIds.length; ++i) {
            if (quest(questIds[i]).kind != ERRAND) revert BadQuest();
            _fallbackErrands.push(questIds[i]);
        }
    }

    // ================================================================== views

    function quest(uint16 questId) public view returns (Quest memory) {
        if (questId == 0 || questId > _quests.length) revert BadQuest();
        return _quests[questId - 1];
    }

    function steps(uint16 questId) external view returns (Step[] memory) {
        return _steps[questId];
    }

    function questCount() external view returns (uint256) {
        return _quests.length;
    }

    /// @notice The 2 errands a character is offered today: hash(character, day) over the Mayor's pool, or the
    ///         fallback list when the Mayor published nothing.
    function offers(uint32 id) external view returns (uint16[ERRAND_OFFERS] memory out) {
        uint32 day = uint32(block.timestamp / 1 days);
        uint16[] storage pool = _errandPool[day].length != 0 ? _errandPool[day] : _fallbackErrands;
        uint256 n = pool.length;
        if (n == 0) return out;
        uint256 r = uint256(keccak256(abi.encode(id, day)));
        out[0] = pool[r % n];
        if (n > 1) out[1] = pool[(r % n + 1 + (r >> 128) % (n - 1)) % n];
    }

    /// @notice Σ E of the requirements for one profession (1-3); CONTRIBUTE, VISIT and counters add nothing.
    function requirementE(Step[] memory s, uint8 profession) public view returns (uint256 e) {
        uint256 v = profession - 1;
        for (uint256 i; i < s.length; ++i) {
            if (s[i].kind == GATHER || s[i].kind == DELIVER) {
                e += uint256(itemRegistry.item(s[i].ref[v]).energyMilli) * s[i].qty[v];
            } else if (s[i].kind == CRAFT) {
                RecipeBook.Recipe memory r = recipes.recipe(s[i].ref[v]);
                e += uint256(itemRegistry.item(r.output).energyMilli) * r.outQty * s[i].qty[v];
            }
        }
    }

    function _add(Quest calldata q, Step[] calldata s) private returns (uint16 questId) {
        if (q.kind > CHAIN || s.length == 0 || s.length > MAX_STEPS || q.prereq > _quests.length) revert BadQuest();
        _quests.push(q);
        // forge-lint: disable-next-line(unsafe-typecast) fewer than 65,535 quests
        questId = uint16(_quests.length);
        for (uint256 i; i < s.length; ++i) {
            if (s[i].kind > MARKET_BUY) revert BadQuest();
            _steps[questId].push(s[i]);
        }
        emit QuestCreated(questId, q.kind, q.contentHash);
    }

    function _authorizeUpgrade(address) internal override onlyRole(DEFAULT_ADMIN_ROLE) {}
}
