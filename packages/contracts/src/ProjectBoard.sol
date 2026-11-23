// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {CharacterRegistry} from "./CharacterRegistry.sol";
import {GameActions} from "./GameActions.sol";
import {RecipeBook} from "./RecipeBook.sol";
import {IGameItems} from "./interfaces/IGameItems.sol";
import {IItemRegistry} from "./interfaces/IItemRegistry.sol";

interface IBoardSilver {
    function grantSilver(uint32 id, uint40 until) external;
}

interface IHomesteadGold {
    function grantGold(uint32 id) external;
}

/// @title ProjectBoard
/// @notice Restoration Projects (ECONOMY §11, TECHSPEC §10): one valley-wide project at a time, its bundles
///         opened one by one with a requirement of κ × max(A_7d, 10) that can only fall. Every donation pays at
///         once; bundle and tier rewards are claimed by each contributor (no loops over players).
/// @dev Projects are append-only catalog data, so Project 4+ ships without a contract change.
contract ProjectBoard is Initializable, AccessControlUpgradeable, PausableUpgradeable, UUPSUpgradeable {
    bytes32 public constant GUARDIAN_ROLE = keccak256("GUARDIAN_ROLE");
    bytes32 public constant CATALOG_ROLE = keccak256("CATALOG_ROLE");

    uint16 public constant MARKS_ID = 1;
    uint256 public constant A_MIN = 10;
    uint256 public constant CHAPTER = 30 days;
    uint256 public constant CATCH_UP_DAYS = 7; // Mayor's stockpile: in a Chapter's last 7 days …
    uint256 public constant CATCH_UP_BPS = 2_500; // … the rest of a bundle that won't make it drops by 25%, once
    uint256 public constant BRONZE = 200_000; // milli-E contributed to one project
    uint256 public constant SILVER = 1_000_000;
    uint256 public constant GOLD = 5_000_000;
    uint256 public constant BUNDLE_MAX_REWARD_E = 200_000; // milli-E of a bundle's item pack, plain classes only
    uint256 public constant GOLD_DECOR_MAX_E = 200_000; // the Gold contributors' exclusive decor

    CharacterRegistry public immutable characters;
    IGameItems public immutable gameItems;
    IItemRegistry public immutable itemRegistry;
    RecipeBook public immutable recipes;
    GameActions public immutable game;
    IBoardSilver public immutable board;
    IHomesteadGold public immutable homestead;

    struct BundleDef {
        uint16[3] items; // 0 = unused
        uint32[3] kappaMilli; // units required per active head, ×1000
        uint16[2] rewardItems; // pack for this bundle's contributors
        uint16[2] rewardQty;
        uint16 rewardRecipe; // recipe for this bundle's contributors, 0 = none
    }

    struct ProjectDef {
        uint8 firstBundle; // index into the bundle list
        uint8 bundleCount;
        uint256 features; // GameActions.unlockEffect bits switched on at completion
        uint8[2] bonusKind; // GameActions.addGatherBonus at completion (bps 0 = unused)
        uint8[2] bonusKey;
        uint16[2] bonusBps;
        uint16 goldDecor; // exclusive decor for Gold contributors, 0 = none
        uint16[3] tierBadges; // Bronze, Silver, Gold
    }

    struct Live {
        uint64[3] requiredMilli; // units × 1000
        uint64[3] donatedMilli;
        uint40 openedAt; // 0 = not opened yet
        bool catchUpUsed;
    }

    ProjectDef[] private _projects;
    BundleDef[] private _bundles;
    // shortcut: uint8 indexes allow 255 bundles over the game's life (~60 projects of 4); widen in an upgrade before then
    uint8 public activeProject; // index; == projectCount() once everything is built
    uint8 public activeBundle; // index into _bundles
    Live private _live;
    uint40 public chapterStart;

    mapping(uint8 => uint40) public bundleCompletedAt;
    mapping(uint8 => mapping(uint32 => uint64)) public contributedE; // project => char => milli-E
    mapping(uint8 => mapping(uint32 => uint64)) public bundleContributedE; // bundle => char => milli-E
    mapping(uint8 => mapping(uint32 => bool)) public bundleClaimed;
    mapping(uint8 => mapping(uint32 => uint8)) public tierClaimed; // 0 none … 3 Gold

    event ProjectAdded(uint8 indexed project, uint8 bundles);
    event BundleOpened(uint8 indexed bundle, uint64[3] requiredMilli);
    event Contributed(uint32 indexed charId, uint8 indexed project, uint8 bundle, uint16 item, uint256 qty, uint256 energyMilli);
    event BundleCompleted(uint8 indexed project, uint8 indexed bundle);
    event ProjectCompleted(uint8 indexed project);
    event RequirementLowered(uint8 indexed bundle, uint64[3] requiredMilli, bool catchUp);
    event BundleRewardClaimed(uint32 indexed charId, uint8 indexed bundle);
    event TierClaimed(uint32 indexed charId, uint8 indexed project, uint8 tier);

    error NoCharacter();
    error NoProject();
    error NotInBundle(uint16 item);
    error BundleFull(uint16 item);
    error NothingToClaim();
    error AlreadyStarted();
    error BadProject();

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor(
        CharacterRegistry characters_,
        IGameItems gameItems_,
        IItemRegistry itemRegistry_,
        RecipeBook recipes_,
        GameActions game_,
        IBoardSilver board_,
        IHomesteadGold homestead_
    ) {
        characters = characters_;
        gameItems = gameItems_;
        itemRegistry = itemRegistry_;
        recipes = recipes_;
        game = game_;
        board = board_;
        homestead = homestead_;
        _disableInitializers();
    }

    function initialize(address admin, address guardian, address catalogAdmin) external initializer {
        __AccessControl_init();
        __Pausable_init();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(GUARDIAN_ROLE, guardian);
        _grantRole(CATALOG_ROLE, catalogAdmin);
    }

    // ================================================================== catalog

    /// @notice Appends a project and its bundles. The next project opens as soon as the previous one completes.
    function addProject(ProjectDef calldata p, BundleDef[] calldata bundles) external onlyRole(CATALOG_ROLE) {
        if (bundles.length == 0 || p.firstBundle != _bundles.length || p.bundleCount != bundles.length) revert BadProject();
        for (uint256 i; i < bundles.length; ++i) {
            BundleDef calldata b = bundles[i];
            if (b.items[0] == 0) revert BadProject();
            for (uint256 k; k < 3; ++k) {
                if ((b.items[k] == 0) != (b.kappaMilli[k] == 0)) revert BadProject();
                if (b.items[k] != 0 && !itemRegistry.exists(b.items[k])) revert BadProject();
            }
            uint256 e;
            for (uint256 k; k < 2; ++k) {
                if (b.rewardItems[k] != 0) e += itemRegistry.rewardE(b.rewardItems[k], b.rewardQty[k]);
            }
            if (e > BUNDLE_MAX_REWARD_E) revert BadProject();
            _bundles.push(b);
        }
        for (uint256 k; k < 2; ++k) {
            if (p.bonusBps[k] != 0 && p.bonusKind[k] > 2) revert BadProject(); // GameActions.addGatherBonus kinds 0-2
        }
        if (p.goldDecor != 0) {
            if (itemRegistry.details(p.goldDecor).charm == 0 || itemRegistry.item(p.goldDecor).energyMilli > GOLD_DECOR_MAX_E) {
                revert BadProject();
            }
        }
        _projects.push(p);
        // forge-lint: disable-next-line(unsafe-typecast) a handful of projects
        emit ProjectAdded(uint8(_projects.length - 1), p.bundleCount);
    }

    /// @notice Starts the Chapter clock (catch-up and Silver rewards). Once, at public opening.
    function startChapters() external onlyRole(GUARDIAN_ROLE) {
        if (chapterStart != 0) revert AlreadyStarted();
        chapterStart = uint40(block.timestamp);
    }

    // ================================================================== donate & poke

    /// @notice Gives bundle goods. Pays 0.5 × E Marks and 1.5 × E Farm Rank XP at once; the rest of `qty` beyond
    ///         what the bundle still needs stays in the Pack.
    function donate(uint16 item, uint256 qty) external whenNotPaused returns (uint256 given) {
        uint32 id = characters.charOf(msg.sender);
        if (id == 0) revert NoCharacter();
        _open();
        BundleDef storage b = _bundles[activeBundle];
        uint256 k;
        while (k < 3 && b.items[k] != item) ++k;
        if (k == 3 || item == 0) revert NotInBundle(item);
        given = (_left(k) + 999) / 1000; // whole units, so the last one may overshoot by under one unit
        if (given > qty) given = qty;
        if (given == 0) revert BundleFull(item);

        gameItems.burn(msg.sender, item, given);
        uint256 e = uint256(itemRegistry.item(item).energyMilli) * given;
        // forge-lint: disable-next-line(unsafe-typecast) bounded by the requirement
        _live.donatedMilli[k] += uint64(given * 1000);
        uint8 p = activeProject;
        uint8 bi = activeBundle;
        // forge-lint: disable-next-line(unsafe-typecast) lifetime contributions stay far below 2^64 milli-E
        contributedE[p][id] += uint64(e);
        // forge-lint: disable-next-line(unsafe-typecast) idem
        bundleContributedE[bi][id] += uint64(e);
        emit Contributed(id, p, bi, item, given, e);

        gameItems.mint(msg.sender, MARKS_ID, e / 2);
        uint256 xp = e * 3 / 2 * (10_000 + game.freshEmberBps(characters.farmRank(id))) / 10_000;
        // forge-lint: disable-next-line(unsafe-typecast) XP of one donation is far below 2^64
        characters.addFarmXp(id, uint64(xp));
        if (_full()) _completeBundle();
    }

    /// @notice Anyone may call it daily: lowers the open bundle's requirement when the valley got quieter, and
    ///         applies the Mayor's stockpile (−25% of what is left, once) near a Chapter's end.
    function poke() external {
        _open();
        Live storage l = _live;
        BundleDef storage b = _bundles[activeBundle];
        uint256 a = _a7d();
        bool lowered;
        for (uint256 k; k < 3 && b.items[k] != 0; ++k) {
            uint256 next = uint256(b.kappaMilli[k]) * a;
            if (next < l.requiredMilli[k]) {
                uint256 rest = _left(k);
                // forge-lint: disable-next-line(unsafe-typecast) only ever smaller
                l.requiredMilli[k] = uint64(l.donatedMilli[k] + rest * next / l.requiredMilli[k]);
                lowered = true;
            }
        }
        bool catchUp = !l.catchUpUsed && _catchUpDue();
        if (catchUp) {
            for (uint256 k; k < 3 && b.items[k] != 0; ++k) {
                // forge-lint: disable-next-line(unsafe-typecast) only ever smaller
                l.requiredMilli[k] -= uint64(_left(k) * CATCH_UP_BPS / 10_000);
            }
            l.catchUpUsed = true;
        }
        if (lowered || catchUp) emit RequirementLowered(activeBundle, l.requiredMilli, catchUp);
        if (_full()) _completeBundle();
    }

    // ================================================================== rewards (pull)

    /// @notice A finished bundle's pack and recipe, for everyone who gave to it. A recipe already known comes
    ///         as its Recipe Scroll instead, so nothing is lost.
    function claimBundleReward(uint8 bundle) external whenNotPaused {
        uint32 id = characters.charOf(msg.sender);
        if (bundleCompletedAt[bundle] == 0 || bundleContributedE[bundle][id] == 0 || bundleClaimed[bundle][id]) {
            revert NothingToClaim();
        }
        bundleClaimed[bundle][id] = true;
        BundleDef storage b = _bundles[bundle];
        for (uint256 k; k < 2; ++k) {
            if (b.rewardItems[k] != 0) gameItems.mint(msg.sender, b.rewardItems[k], b.rewardQty[k]);
        }
        uint16 r = b.rewardRecipe;
        if (r != 0) {
            if (!characters.knows(id, r)) characters.learn(id, r);
            else if (recipes.recipe(r).scroll != 0) gameItems.mint(msg.sender, recipes.recipe(r).scroll, 1);
            // shortcut: a known recipe without a scroll pays nothing extra; no catalog reward hits that case today
        }
        emit BundleRewardClaimed(id, bundle);
    }

    /// @notice Contributor tiers of a finished project (absolute thresholds, not ranks): Bronze ≥ 200E,
    ///         Silver ≥ 1,000E (+1 Notice Board slot through the next Chapter), Gold ≥ 5,000E (+1 work slot,
    ///         +8 storage, exclusive decor). Claims every tier reached and not claimed yet.
    function claimTier(uint8 project) external whenNotPaused {
        uint32 id = characters.charOf(msg.sender);
        if (project >= activeProject) revert NothingToClaim(); // not finished yet
        uint256 c = contributedE[project][id];
        uint8 reached = c >= GOLD ? 3 : c >= SILVER ? 2 : c >= BRONZE ? 1 : 0;
        uint8 from = tierClaimed[project][id];
        if (reached <= from) revert NothingToClaim();
        tierClaimed[project][id] = reached;
        ProjectDef storage p = _projects[project];
        for (uint8 t = from + 1; t <= reached; ++t) {
            characters.awardBadge(id, p.tierBadges[t - 1]);
            if (t == 2) board.grantSilver(id, _nextChapterEnd());
            if (t == 3) {
                homestead.grantGold(id);
                if (p.goldDecor != 0) gameItems.mint(msg.sender, p.goldDecor, 1);
            }
            emit TierClaimed(id, project, t);
        }
    }

    // ================================================================== views

    function projectCount() external view returns (uint256) {
        return _projects.length;
    }

    function projectDef(uint8 i) external view returns (ProjectDef memory) {
        return _projects[i];
    }

    function bundleDef(uint8 i) external view returns (BundleDef memory) {
        return _bundles[i];
    }

    function live() external view returns (Live memory) {
        return _live;
    }

    function pause(bool paused_) external onlyRole(GUARDIAN_ROLE) {
        if (paused_) _pause();
        else _unpause();
    }

    // ================================================================== internals

    /// @dev Opens the active bundle the first time anyone touches it: requirement = κ × max(A_7d, 10).
    function _open() private {
        if (activeProject >= _projects.length) revert NoProject();
        Live storage l = _live;
        if (l.openedAt != 0) return;
        BundleDef storage b = _bundles[activeBundle];
        uint256 a = _a7d();
        for (uint256 k; k < 3; ++k) {
            // forge-lint: disable-next-line(unsafe-typecast) κ × heads stays far below 2^64
            l.requiredMilli[k] = uint64(uint256(b.kappaMilli[k]) * a);
        }
        l.openedAt = uint40(block.timestamp);
        emit BundleOpened(activeBundle, l.requiredMilli);
    }

    /// @dev What item slot `k` of the open bundle still needs, in milli-units (never negative).
    function _left(uint256 k) private view returns (uint256) {
        (uint256 req, uint256 don) = (_live.requiredMilli[k], _live.donatedMilli[k]);
        return don >= req ? 0 : req - don;
    }

    function _full() private view returns (bool) {
        BundleDef storage b = _bundles[activeBundle];
        for (uint256 k; k < 3 && b.items[k] != 0; ++k) {
            if (_live.donatedMilli[k] < _live.requiredMilli[k]) return false;
        }
        return true;
    }

    function _completeBundle() private {
        uint8 bi = activeBundle;
        uint8 p = activeProject;
        bundleCompletedAt[bi] = uint40(block.timestamp);
        delete _live;
        emit BundleCompleted(p, bi);
        ProjectDef storage def = _projects[p];
        ++activeBundle;
        if (activeBundle < def.firstBundle + def.bundleCount) return;
        ++activeProject;
        if (def.features != 0) game.unlockEffect(def.features);
        for (uint256 k; k < 2; ++k) {
            if (def.bonusBps[k] != 0) game.addGatherBonus(def.bonusKind[k], def.bonusKey[k], def.bonusBps[k]);
        }
        emit ProjectCompleted(p);
    }

    /// @dev Average daily active characters over the last 7 full days, at least A_MIN.
    function _a7d() private view returns (uint256) {
        uint256 today = block.timestamp / 1 days;
        uint256 sum;
        for (uint256 i = 1; i <= 7; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast) day numbers fit uint32
            sum += game.activeCount(uint32(today - i));
        }
        sum /= 7;
        return sum < A_MIN ? A_MIN : sum;
    }

    /// @dev Last 7 days of a Chapter and this bundle won't make it at its pace so far.
    function _catchUpDue() private view returns (bool) {
        if (chapterStart == 0) return false;
        uint256 into = (block.timestamp - chapterStart) % CHAPTER;
        uint256 left = CHAPTER - into;
        if (left > CATCH_UP_DAYS * 1 days) return false;
        uint256 open = block.timestamp - _live.openedAt;
        if (open < 1 days) open = 1 days;
        BundleDef storage b = _bundles[activeBundle];
        for (uint256 k; k < 3 && b.items[k] != 0; ++k) {
            uint256 projected = _live.donatedMilli[k] + _live.donatedMilli[k] * left / open;
            if (projected < _live.requiredMilli[k]) return true;
        }
        return false;
    }

    function _nextChapterEnd() private view returns (uint40) {
        if (chapterStart == 0) return uint40(block.timestamp + 2 * CHAPTER);
        uint256 n = (block.timestamp - chapterStart) / CHAPTER;
        return uint40(chapterStart + (n + 2) * CHAPTER);
    }

    function _authorizeUpgrade(address) internal override onlyRole(DEFAULT_ADMIN_ROLE) {}
}
