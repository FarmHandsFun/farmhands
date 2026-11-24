// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {CharacterRegistry} from "./CharacterRegistry.sol";
import {EconomyConfig} from "./EconomyConfig.sol";
import {RecipeBook} from "./RecipeBook.sol";
import {
    QuestBook, TUTORIAL, MAIN, BOUNTY, ERRAND, CHAIN, GATHER, CRAFT, DELIVER, CONTRIBUTE, VISIT, EAT, ORDER_DELIVER,
    MARKET_SELL, MARKET_BUY
} from "./QuestBook.sol";
import {IGameItems} from "./interfaces/IGameItems.sol";
import {IItemRegistry} from "./interfaces/IItemRegistry.sol";

/// @notice The progress counters quests read (all public on their own contracts).
interface IQuestSources {
    // GameActions
    function gatherCount(uint32 id, uint16 item) external view returns (uint32);
    function mealsEaten(uint32 id, uint16 item) external view returns (uint32);
    function activeCount(uint32 day) external view returns (uint32);
    function freshEmberBps(uint8 rank) external view returns (uint256);
    // Workshop
    function craftCount(uint32 id, uint16 recipe) external view returns (uint32);
    // Board
    function ordersDelivered(uint32 id) external view returns (uint32);
    function orderMarks(uint32 day) external view returns (uint256);
    // ProjectBoard
    function contributedE(uint8 project, uint32 id) external view returns (uint64);
    function activeProject() external view returns (uint8);
    function chapterStart() external view returns (uint40);
    // GameItems
    function buyFills(address a) external view returns (uint32);
    function sellFills(address a) external view returns (uint32);
    function packOf(address a, uint256 id) external view returns (uint256);
}

/// @title QuestBoard
/// @notice Each Keeper's quest progress (GDD §5, TECHSPEC §9). Steps read counters other contracts already keep,
///         so quests never need hooks in them. One `submit` clears every step already satisfied. Tutorial and
///         Founders' Path quests start themselves and stay outside the 5-quest log; the rest are accepted.
/// @dev Rewards: catalog quests pay their fixed reward once; formula quests pay Σ E × factor in Marks within a
///      weekly per-character budget (Marks are cut when it runs out, XP never is) and Σ E in XP.
contract QuestBoard is Initializable, AccessControlUpgradeable, PausableUpgradeable, UUPSUpgradeable {
    bytes32 public constant GUARDIAN_ROLE = keccak256("GUARDIAN_ROLE");

    uint16 public constant MARKS_ID = 1;
    uint8 public constant CURRENT_PROJECT = 255;
    uint256 public constant QUEST_LOG = 5; // active bounties, errands and chains
    uint256 public constant MAX_CHAINS = 2;
    uint256 public constant CHAIN_COOLDOWN = 1 days;
    uint256 public constant LAUNCH_BUDGET_BASE = 45_000 * 7; // milli-Marks per head per week before any history

    CharacterRegistry public immutable characters;
    IGameItems public immutable gameItems;
    IItemRegistry public immutable itemRegistry;
    RecipeBook public immutable recipes;
    EconomyConfig public immutable config;
    QuestBook public immutable book;
    IQuestSources public immutable game;
    IQuestSources public immutable workshop;
    IQuestSources public immutable board;
    IQuestSources public immutable projects;

    struct Progress {
        uint8 step;
        bool active;
        bool done;
        uint8 project; // the project open at accept, for CONTRIBUTE to "current"
        uint40 acceptedAt;
        uint32 doneDay; // errands: 1 + UTC day last finished (an errand can be done again on another day)
        uint8 prof; // the profession the step baselines were taken for
    }

    mapping(uint32 => mapping(uint16 => Progress)) private _progress;
    // every step's counter at quest start: work done after accepting counts in any order (tutorials read lifetime)
    mapping(uint32 => mapping(uint16 => uint64[5])) private _snaps;
    mapping(uint32 => uint8) public logCount;
    mapping(uint32 => uint8) public chainCount;
    mapping(uint32 => uint40) public chainCooldownUntil;
    mapping(uint32 => mapping(uint32 => uint256)) public questMarksWeek; // char => week => milli-Marks paid

    event QuestAccepted(uint32 indexed charId, uint16 indexed questId);
    event StepCompleted(uint32 indexed charId, uint16 indexed questId, uint8 step);
    // energyMilli = Σ E of the requirements (CONTRIBUTE excluded: it already counts as a donation), for the leaderboard
    event QuestCompleted(uint32 indexed charId, uint16 indexed questId, uint256 energyMilli, uint256 marks, uint256 xp);
    event QuestAbandoned(uint32 indexed charId, uint16 indexed questId);

    error NoCharacter();
    error NotAvailable(uint16 questId);
    error LogFull();
    error NotActive(uint16 questId);
    error Expired(uint16 questId);
    error NotDeliverAny(uint16 questId);

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor(
        CharacterRegistry characters_,
        IGameItems gameItems_,
        IItemRegistry itemRegistry_,
        RecipeBook recipes_,
        EconomyConfig config_,
        QuestBook book_,
        IQuestSources[4] memory sources // GameActions, Workshop, Board, ProjectBoard
    ) {
        characters = characters_;
        gameItems = gameItems_;
        itemRegistry = itemRegistry_;
        recipes = recipes_;
        config = config_;
        book = book_;
        game = sources[0];
        workshop = sources[1];
        board = sources[2];
        projects = sources[3];
        _disableInitializers();
    }

    function initialize(address admin, address guardian) external initializer {
        __AccessControl_init();
        __Pausable_init();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(GUARDIAN_ROLE, guardian);
    }

    // ================================================================== play

    /// @notice Takes a bounty, errand (one of today's two offers) or chain into the Quest Log.
    function accept(uint16 questId) external whenNotPaused {
        uint32 id = _charId();
        QuestBook.Quest memory q = book.quest(questId);
        if (q.kind < BOUNTY) revert NotAvailable(questId);
        Progress storage p = _progress[id][questId];
        if (p.active || p.done || p.doneDay == block.timestamp / 1 days + 1 || !_open(id, questId, q)) revert NotAvailable(questId);
        if (q.kind == ERRAND) {
            uint16[2] memory o = book.offers(id);
            if (o[0] != questId && o[1] != questId) revert NotAvailable(questId);
        }
        if (logCount[id] >= QUEST_LOG) revert LogFull();
        if (q.kind == CHAIN) {
            if (chainCount[id] >= MAX_CHAINS || block.timestamp < chainCooldownUntil[id]) revert LogFull();
            ++chainCount[id];
        }
        ++logCount[id];
        _begin(id, questId, p);
        emit QuestAccepted(id, questId);
    }

    /// @notice Clears every step of `questId` already satisfied (DELIVER steps burn their items) and pays the
    ///         reward when the last one is done. Tutorial and Founders' Path quests start on the first submit.
    function submit(uint16 questId) external whenNotPaused {
        uint32 id = _charId();
        QuestBook.Quest memory q = book.quest(questId);
        Progress storage p = _progress[id][questId];
        if (q.kind < BOUNTY && !p.active && !p.done) {
            if (!_open(id, questId, q)) revert NotAvailable(questId);
            _begin(id, questId, p);
        }
        if (!p.active) revert NotActive(questId);
        if (q.durationSec != 0 && block.timestamp > p.acceptedAt + q.durationSec) revert Expired(questId);
        QuestBook.Step[] memory s = book.steps(questId);
        uint8 prof = characters.professionOf(id);
        if (prof != p.prof) _rebase(id, questId, p, s, prof);
        bool lifetime = q.kind == TUTORIAL;
        while (p.step < s.length && _stepDone(id, questId, p, s[p.step], prof, lifetime)) {
            emit StepCompleted(id, questId, p.step);
            ++p.step;
        }
        if (p.step == s.length) _finish(id, questId, q, s, p, prof);
    }

    /// @notice Late joiners: a CONTRIBUTE step whose project is already finished is cleared by handing over any
    ///         non-Marks goods worth the same E. Nobody is blocked by a project they arrived too late for.
    function submitDeliverAny(uint16 questId, uint16[] calldata items, uint256[] calldata qtys) external whenNotPaused {
        uint32 id = _charId();
        Progress storage p = _progress[id][questId];
        if (!p.active || items.length != qtys.length) revert NotActive(questId);
        QuestBook.Quest memory q = book.quest(questId);
        if (q.durationSec != 0 && block.timestamp > p.acceptedAt + q.durationSec) revert Expired(questId);
        QuestBook.Step[] memory s = book.steps(questId);
        uint8 prof = characters.professionOf(id);
        QuestBook.Step memory step = s[p.step];
        if (step.kind != CONTRIBUTE || projects.activeProject() <= _project(p.project, step, prof)) revert NotDeliverAny(questId);
        uint256 e;
        for (uint256 i; i < items.length; ++i) {
            IItemRegistry.Item memory it = itemRegistry.item(items[i]);
            // Festival Tickets lapse with their event: they buy nothing, here either
            if (items[i] == MARKS_ID || it.class == IItemRegistry.ItemClass.TICKET) revert NotDeliverAny(questId);
            e += uint256(it.energyMilli) * qtys[i];
        }
        if (e < uint256(step.qty[prof - 1]) * 1000) revert NotDeliverAny(questId);
        gameItems.burnBatch(msg.sender, items, qtys);
        emit StepCompleted(id, questId, p.step);
        ++p.step;
        if (p.step == s.length) _finish(id, questId, q, s, p, prof);
    }

    /// @notice Drops a quest from the log. Delivered items don't come back; a dropped chain waits 24h.
    function abandon(uint16 questId) external {
        uint32 id = _charId();
        uint8 kind = book.quest(questId).kind;
        if (!_progress[id][questId].active || kind < BOUNTY) revert NotActive(questId);
        delete _progress[id][questId];
        delete _snaps[id][questId];
        --logCount[id];
        if (kind == CHAIN) {
            --chainCount[id];
            chainCooldownUntil[id] = uint40(block.timestamp + CHAIN_COOLDOWN);
        }
        emit QuestAbandoned(id, questId);
    }

    // ================================================================== views

    function progress(uint32 id, uint16 questId) external view returns (Progress memory) {
        return _progress[id][questId];
    }

    /// @notice How many of the next steps `submit` would clear right now, 0 when it would change nothing, so an
    ///         agent submits only when it helps. Tutorial and Founders' Path quests count as started here, the way
    ///         `submit` starts them. Two DELIVER steps of one item both count the same Pack: read it as "at least".
    function readySteps(uint32 id, uint16 questId) external view returns (uint256 n) {
        QuestBook.Quest memory q = book.quest(questId);
        Progress memory p = _progress[id][questId];
        bool fresh = !p.active;
        if (fresh && (q.kind >= BOUNTY || p.done || !_open(id, questId, q))) return 0;
        if (!fresh && q.durationSec != 0 && block.timestamp > p.acceptedAt + q.durationSec) return 0;
        QuestBook.Step[] memory s = book.steps(questId);
        uint8 prof = characters.professionOf(id);
        address owner = characters.ownerOf(id);
        if (fresh) (p.step, p.project, p.prof) = (0, projects.activeProject(), prof);
        for (uint256 i = p.step; i < s.length; ++i) {
            // a step counts from its baseline; one that is new for this character, or whose target changed with a
            // profession switch, counts from now (submit takes that baseline in _begin / _rebase)
            bool rebased = fresh || s[i].ref[p.prof - 1] != s[i].ref[prof - 1];
            uint256 base = q.kind == TUTORIAL ? 0 : rebased ? _counter(id, owner, p.project, s[i], prof) : _snaps[id][questId][i];
            if (!_ready(id, owner, p.project, s[i], prof, base)) break;
            ++n;
        }
    }

    /// @notice Weekly Marks budget for formula quests: QUEST_CAP × Notice Board Marks per active head over the
    ///         last 7 days (45E × 7 per head before there is any history).
    function weeklyQuestBudget() public view returns (uint256) {
        uint256 today = block.timestamp / 1 days;
        uint256 marks;
        uint256 heads;
        for (uint256 i = 1; i <= 7; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast) day numbers fit uint32
            uint32 day = uint32(today - i);
            marks += board.orderMarks(day);
            heads += game.activeCount(day);
        }
        heads /= 7;
        uint256 perHead = marks == 0 ? LAUNCH_BUDGET_BASE : marks / (heads == 0 ? 1 : heads);
        return perHead * config.param(EconomyConfig.Param.QUEST_CAP) / 10_000;
    }

    function pause(bool paused_) external onlyRole(GUARDIAN_ROLE) {
        if (paused_) _pause();
        else _unpause();
    }

    // ================================================================== internals

    /// @dev Rank, prerequisite, the Founders' Path act's project, and the acceptance window.
    function _open(uint32 id, uint16 questId, QuestBook.Quest memory q) private view returns (bool) {
        if (characters.farmRank(id) < q.minRank) return false;
        if (q.prereq != 0 && !_progress[id][q.prereq].done) return false;
        if (q.kind == MAIN) {
            QuestBook.Step[] memory s = book.steps(questId);
            for (uint256 i; i < s.length; ++i) {
                if (s[i].kind == CONTRIBUTE && projects.activeProject() < s[i].ref[0]) return false; // opens with its project
            }
        }
        uint256 until = q.validUntil;
        if (q.week != 0) {
            uint256 start = projects.chapterStart();
            until = start == 0 ? type(uint256).max : start + uint256(q.week) * 7 days;
        }
        return until == 0 || block.timestamp <= until;
    }

    function _begin(uint32 id, uint16 questId, Progress storage p) private {
        p.step = 0; // a repeated errand starts over
        p.active = true;
        p.acceptedAt = uint40(block.timestamp);
        p.project = projects.activeProject();
        QuestBook.Step[] memory s = book.steps(questId);
        uint8 prof = characters.professionOf(id);
        p.prof = prof;
        for (uint256 i; i < s.length; ++i) {
            _snaps[id][questId][i] = _counter(id, msg.sender, p.project, s[i], prof);
        }
    }

    /// @dev After a profession switch, the steps left whose target differs per profession (Wheat for a Farmer,
    ///      Stone for a Miner) count from now for the new one. Steps done stay done; shared targets keep counting.
    function _rebase(uint32 id, uint16 questId, Progress storage p, QuestBook.Step[] memory s, uint8 prof) private {
        for (uint256 i = p.step; i < s.length; ++i) {
            if (s[i].ref[p.prof - 1] != s[i].ref[prof - 1]) _snaps[id][questId][i] = _counter(id, msg.sender, p.project, s[i], prof);
        }
        p.prof = prof;
    }

    function _stepDone(uint32 id, uint16 questId, Progress storage p, QuestBook.Step memory s, uint8 prof, bool lifetime)
        private
        returns (bool)
    {
        if (!_ready(id, msg.sender, p.project, s, prof, lifetime ? 0 : _snaps[id][questId][p.step])) return false; // keep progress
        if (s.kind == DELIVER) gameItems.burn(msg.sender, s.ref[prof - 1], s.qty[prof - 1]);
        return true;
    }

    /// @dev One step's condition, shared by submit and readySteps so the two can never disagree.
    function _ready(uint32 id, address owner, uint8 project, QuestBook.Step memory s, uint8 prof, uint256 base)
        private
        view
        returns (bool)
    {
        uint256 need = s.qty[prof - 1];
        if (s.kind == VISIT) return true;
        if (s.kind == DELIVER) return IQuestSources(address(gameItems)).packOf(owner, s.ref[prof - 1]) >= need;
        uint256 have = _counter(id, owner, project, s, prof) - base;
        return have >= (s.kind == CONTRIBUTE ? need * 1000 : need);
    }

    function _counter(uint32 id, address owner, uint8 project, QuestBook.Step memory s, uint8 prof) private view returns (uint64) {
        uint16 ref = s.ref[prof - 1];
        uint8 k = s.kind;
        if (k == GATHER) return game.gatherCount(id, ref);
        if (k == CRAFT) return workshop.craftCount(id, ref);
        if (k == EAT) return game.mealsEaten(id, ref);
        if (k == ORDER_DELIVER) return board.ordersDelivered(id);
        if (k == MARKET_SELL) return IQuestSources(address(gameItems)).sellFills(owner);
        if (k == MARKET_BUY) return IQuestSources(address(gameItems)).buyFills(owner);
        if (k == CONTRIBUTE) return projects.contributedE(_project(project, s, prof), id);
        return 0;
    }

    function _project(uint8 current, QuestBook.Step memory s, uint8 prof) private pure returns (uint8) {
        uint16 ref = s.ref[prof - 1];
        // forge-lint: disable-next-line(unsafe-typecast) project indexes are small
        return ref == CURRENT_PROJECT ? current : uint8(ref);
    }

    function _finish(
        uint32 id,
        uint16 questId,
        QuestBook.Quest memory q,
        QuestBook.Step[] memory s,
        Progress storage p,
        uint8 prof
    ) private {
        p.active = false;
        // errands come back on other days (the fallback list must last through a long Mayor outage)
        if (q.kind == ERRAND) p.doneDay = uint32(block.timestamp / 1 days + 1);
        else p.done = true;
        if (q.kind >= BOUNTY) {
            --logCount[id];
            if (q.kind == CHAIN) --chainCount[id];
        }
        uint256 e = book.requirementE(s, prof);
        uint256 marks = q.marksMilli;
        uint256 xp = uint256(q.xp) * 1000;
        if (q.factorBps != 0) {
            uint32 week = uint32(block.timestamp / 7 days);
            uint256 room = weeklyQuestBudget();
            uint256 used = questMarksWeek[id][week];
            marks = e * q.factorBps / 10_000;
            marks = used >= room ? 0 : marks > room - used ? room - used : marks;
            questMarksWeek[id][week] = used + marks;
            xp += e;
        }
        if (marks != 0) gameItems.mint(msg.sender, MARKS_ID, marks);
        // forge-lint: disable-next-line(unsafe-typecast) XP of one quest is far below 2^64
        characters.addFarmXp(id, uint64(xp * (10_000 + game.freshEmberBps(characters.farmRank(id))) / 10_000));
        for (uint256 k; k < 2; ++k) {
            if (q.rewardItems[k] != 0) gameItems.mint(msg.sender, q.rewardItems[k], q.rewardQty[k]);
        }
        if (q.rewardRecipe != 0) {
            if (!characters.knows(id, q.rewardRecipe)) characters.learn(id, q.rewardRecipe);
            else if (recipes.recipe(q.rewardRecipe).scroll != 0) gameItems.mint(msg.sender, recipes.recipe(q.rewardRecipe).scroll, 1);
        }
        if (q.badge != 0) characters.awardBadge(id, q.badge);
        emit QuestCompleted(id, questId, e, marks, xp);
    }

    function _charId() private view returns (uint32 id) {
        id = characters.charOf(msg.sender);
        if (id == 0) revert NoCharacter();
    }

    function _authorizeUpgrade(address) internal override onlyRole(DEFAULT_ADMIN_ROLE) {}
}
