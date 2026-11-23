// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {CharacterRegistry} from "./CharacterRegistry.sol";
import {EconomyConfig} from "./EconomyConfig.sol";
import {GameActions} from "./GameActions.sol";
import {RecipeBook} from "./RecipeBook.sol";
import {IGameItems} from "./interfaces/IGameItems.sol";
import {IItemRegistry} from "./interfaces/IItemRegistry.sol";

interface IProjects {
    function activeProject() external view returns (uint8); // = projects completed
}

/// @title Workshop
/// @notice Crafting and throwing items away (TECHSPEC §7). UUPS behind the timelock. Ember is spent through
///         GameActions (MODULE_ROLE), so there is still one Ember balance per farmhand.
contract Workshop is Initializable, AccessControlUpgradeable, PausableUpgradeable, UUPSUpgradeable {
    bytes32 public constant GUARDIAN_ROLE = keccak256("GUARDIAN_ROLE");
    uint16 public constant MARKS_ID = 1;

    CharacterRegistry public immutable characters;
    IGameItems public immutable gameItems;
    IItemRegistry public immutable itemRegistry;
    RecipeBook public immutable recipes;
    EconomyConfig public immutable config;
    GameActions public immutable game;
    IProjects public immutable projects;
    uint16 private immutable _waterItem1; // the Old Mill boosts Flour and Plank
    uint16 private immutable _waterItem2;

    mapping(uint32 => mapping(uint16 => uint32)) public craftCount; // recipe => crafts, read by quests
    mapping(uint32 => mapping(uint16 => uint32)) public carryMilli; // Water Power fractions per output item

    // Crafted carries the Ember spent so the indexer can cap leaderboard credit by own work (ECONOMY §12).
    event Crafted(uint32 indexed charId, uint16 indexed recipeId, uint256 times, uint256 outQty, uint256 emberMilli);
    event Discarded(uint32 indexed charId, uint16 indexed item, uint256 qty);

    error NoCharacter();
    error BadAmount();
    error RecipeLocked(uint16 recipeId);
    error WrongStation(uint16 recipeId);
    error PackOverloaded();

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor(
        CharacterRegistry characters_,
        IGameItems gameItems_,
        IItemRegistry itemRegistry_,
        RecipeBook recipes_,
        EconomyConfig config_,
        GameActions game_,
        IProjects projects_,
        uint16[2] memory waterItems
    ) {
        characters = characters_;
        gameItems = gameItems_;
        itemRegistry = itemRegistry_;
        recipes = recipes_;
        config = config_;
        game = game_;
        projects = projects_;
        _waterItem1 = waterItems[0];
        _waterItem2 = waterItems[1];
        _disableInitializers();
    }

    function initialize(address admin, address guardian) external initializer {
        __AccessControl_init();
        __Pausable_init();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(GUARDIAN_ROLE, guardian);
    }

    /// @notice Crafts `times` at once. Processing stations need the recipe's profession to be the active one.
    ///         Processing gives profession XP = Ember spent; the workbench gives Farm Rank XP = 0.2 × output E.
    function craft(uint16 recipeId, uint16 times) external whenNotPaused {
        if (times == 0) revert BadAmount();
        uint32 id = _charId();
        uint8 prof = characters.professionOf(id);
        uint8 rank = characters.farmRank(id);
        RecipeBook.Recipe memory r = recipes.recipe(recipeId);
        if (!_knows(id, rank, r, recipeId)) revert RecipeLocked(recipeId);
        bool processing = r.station == RecipeBook.Station.PROCESSING;
        if (processing && r.profession != prof) revert WrongStation(recipeId);
        if (game.overloaded(id, msg.sender)) revert PackOverloaded();

        uint256 cost = uint256(r.energy) * 1000 * times;
        game.spendEmber(id, cost);

        uint256 n;
        while (n < 4 && r.inItems[n] != 0) ++n;
        uint16[] memory ids = new uint16[](n);
        uint256[] memory qtys = new uint256[](n);
        for (uint256 k; k < n; ++k) {
            ids[k] = r.inItems[k];
            qtys[k] = uint256(r.inQty[k]) * times;
        }
        gameItems.burnBatch(msg.sender, ids, qtys);

        uint256 out = uint256(r.outQty) * times;
        if (game.effects() & game.EFFECT_WATER_POWER() != 0 && (r.output == _waterItem1 || r.output == _waterItem2)) {
            uint256 wp = config.param(EconomyConfig.Param.WATER_POWER);
            uint256 total = out * (10_000 + wp) / 10 + carryMilli[id][r.output]; // milli-units
            out = total / 1000;
            // forge-lint: disable-next-line(unsafe-typecast) remainder of a division by 1000
            carryMilli[id][r.output] = uint32(total % 1000);
        }
        gameItems.mint(msg.sender, r.output, out);
        craftCount[id][recipeId] += times;
        emit Crafted(id, recipeId, times, out, cost);

        uint256 bonus = 10_000 + game.freshEmberBps(rank);
        if (processing) {
            // forge-lint: disable-next-line(unsafe-typecast) XP per craft call is far below 2^64
            uint64 xp = uint64(cost * bonus / 10_000);
            characters.addProfXp(id, prof, xp);
            characters.addFarmXp(id, xp);
        } else {
            uint256 xp = uint256(itemRegistry.item(r.output).energyMilli) * r.outQty * times / 5;
            // forge-lint: disable-next-line(unsafe-typecast) XP per craft call is far below 2^64
            characters.addFarmXp(id, uint64(xp * bonus / 10_000));
        }
    }

    /// @notice Throws items away (from the Pack): the way out when a full Pack holds things nobody buys.
    function discard(uint16 item, uint256 qty) external whenNotPaused {
        uint32 id = _charId();
        if (item == MARKS_ID || qty == 0) revert BadAmount();
        gameItems.burn(msg.sender, item, qty);
        emit Discarded(id, item, qty);
    }

    function pause(bool paused_) external onlyRole(GUARDIAN_ROLE) {
        if (paused_) _pause();
        else _unpause();
    }

    function _charId() private view returns (uint32 id) {
        id = characters.charOf(msg.sender);
        if (id == 0) revert NoCharacter();
    }

    /// @dev START, RANK and PROF_LEVEL recipes are known as soon as their condition holds, and a project's
    ///      everyone-recipes once it completes; the rest are learned (quest, bundle, event, Recipe Scroll) and
    ///      recorded in CharacterRegistry.
    function _knows(uint32 id, uint8 rank, RecipeBook.Recipe memory r, uint16 recipeId) private view returns (bool) {
        if (r.source == RecipeBook.Source.START) return true;
        if (r.source == RecipeBook.Source.RANK) return rank >= r.sourceValue;
        if (r.source == RecipeBook.Source.PROF_LEVEL) return characters.profLevel(id, r.profession) >= r.sourceValue;
        if (r.source == RecipeBook.Source.PROJECT && r.sourceValue != 0 && projects.activeProject() >= r.sourceValue) return true;
        return characters.knows(id, recipeId);
    }

    function _authorizeUpgrade(address) internal override onlyRole(DEFAULT_ADMIN_ROLE) {}
}
