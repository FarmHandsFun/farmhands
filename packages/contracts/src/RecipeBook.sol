// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IItemRegistry} from "./interfaces/IItemRegistry.sol";

/// @title RecipeBook
/// @notice Append-only recipes (TECHSPEC §4). Every recipe's output E is recomputed from its inputs on add,
///         so one data mistake can't create a cheap item, and an item has at most one recipe.
/// @dev The E check also rules out recipe cycles: an output always has more E than each of its inputs.
contract RecipeBook is AccessControl {
    bytes32 public constant CATALOG_ADMIN = keccak256("CATALOG_ADMIN");
    uint256 public constant MAX_INPUTS = 4;
    uint16 private constant MARKS_ID = 1;

    enum Station {
        PROCESSING,
        WORKBENCH
    }

    /// @dev How a character learns the recipe. START/RANK/PROF_LEVEL are granted by GameActions; the others
    ///      by the contract that knows the event (QuestBoard, ProjectBoard, event shop, Recipe Scroll).
    enum Source {
        START,
        RANK,
        PROF_LEVEL,
        QUEST,
        PROJECT,
        EVENT,
        SCROLL
    }

    struct Recipe {
        uint16 output;
        uint8 outQty;
        uint8 energy; // Ember per craft
        Station station;
        uint8 profession; // 0 = anyone
        Source source;
        uint8 sourceValue; // RANK / PROF_LEVEL: the level; PROJECT: project index + 1 if everyone learns it when that
        // project completes (0 = only its bundle's contributors); else 0
        uint16 scroll; // Recipe Scroll item that teaches it, 0 = none
        uint16[4] inItems; // filled from index 0, unused = 0
        uint8[4] inQty;
    }

    IItemRegistry public immutable items;
    mapping(uint16 => Recipe) private _recipes;
    uint16 public recipeCount;
    mapping(uint16 => uint16) public recipeOf; // output item => recipe id
    mapping(uint16 => uint16) public recipeOfScroll; // scroll item => recipe id

    event RecipeAdded(uint16 indexed id, Recipe recipe);

    error IdMismatch(uint16 expected, uint16 given);
    error InvalidRecipe(uint16 id);
    error EnergyMismatch(uint16 id, uint256 expectedMilli, uint256 catalogMilli);
    error UnknownRecipe(uint16 id);

    constructor(address admin, address catalogAdmin, IItemRegistry items_) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(CATALOG_ADMIN, catalogAdmin);
        items = items_;
    }

    function addRecipes(uint16 firstId, Recipe[] calldata rs) external onlyRole(CATALOG_ADMIN) {
        if (firstId != recipeCount + 1 || uint256(firstId) + rs.length > type(uint16).max) {
            revert IdMismatch(recipeCount + 1, firstId);
        }
        for (uint256 i; i < rs.length; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast) bounded by the check above
            uint16 id = firstId + uint16(i);
            Recipe calldata r = rs[i];
            _check(id, r);
            _recipes[id] = r;
            recipeOf[r.output] = id;
            if (r.scroll != 0) recipeOfScroll[r.scroll] = id;
            emit RecipeAdded(id, r);
        }
        // forge-lint: disable-next-line(unsafe-typecast) bounded by the check above
        recipeCount = firstId + uint16(rs.length) - 1;
    }

    function recipe(uint16 id) external view returns (Recipe memory) {
        if (id == 0 || id > recipeCount) revert UnknownRecipe(id);
        return _recipes[id];
    }

    function _check(uint16 id, Recipe calldata r) private view {
        if (!items.exists(r.output) || recipeOf[r.output] != 0) revert InvalidRecipe(id);
        IItemRegistry.ItemClass oc = items.item(r.output).class;
        if (
            oc == IItemRegistry.ItemClass.MARKS || oc == IItemRegistry.ItemClass.T0
                || oc == IItemRegistry.ItemClass.SCROLL || oc == IItemRegistry.ItemClass.TICKET
        ) revert InvalidRecipe(id);
        if (r.outQty == 0 || r.energy == 0 || r.profession > 6) revert InvalidRecipe(id); // CharacterRegistry.MAX_PROFESSIONS
        bool levelGated = r.source == Source.RANK || r.source == Source.PROF_LEVEL;
        if (levelGated ? r.sourceValue == 0 : r.sourceValue != 0 && r.source != Source.PROJECT) revert InvalidRecipe(id);
        // processing stations and profession-level unlocks belong to one profession
        if ((r.station == Station.PROCESSING || r.source == Source.PROF_LEVEL) && r.profession == 0) revert InvalidRecipe(id);

        // Recipes locked by rank or level have no scroll (ECONOMY §5); one scroll teaches one recipe.
        if (r.scroll != 0) {
            if (levelGated || recipeOfScroll[r.scroll] != 0 || !items.exists(r.scroll)) revert InvalidRecipe(id);
            if (items.item(r.scroll).class != IItemRegistry.ItemClass.SCROLL) revert InvalidRecipe(id);
        }

        uint256 inputMilli = uint256(r.energy) * 1000;
        for (uint256 k; k < MAX_INPUTS; ++k) {
            uint16 inItem = r.inItems[k];
            if ((inItem == 0) != (r.inQty[k] == 0)) revert InvalidRecipe(id);
            if (inItem == 0) {
                if (k == 0) revert InvalidRecipe(id);
                for (uint256 j = k + 1; j < MAX_INPUTS; ++j) {
                    if (r.inItems[j] != 0 || r.inQty[j] != 0) revert InvalidRecipe(id); // inputs are contiguous
                }
                break;
            }
            if (inItem == MARKS_ID || !items.exists(inItem)) revert InvalidRecipe(id);
            for (uint256 j; j < k; ++j) {
                if (r.inItems[j] == inItem) revert InvalidRecipe(id);
            }
            inputMilli += uint256(items.item(inItem).energyMilli) * r.inQty[k];
        }
        // E_out = (Σ E_in × qty + energy) / outQty, rounded down: the generator uses the same integer rule
        uint256 expected = inputMilli / r.outQty;
        uint256 catalog = items.item(r.output).energyMilli;
        if (catalog != expected) revert EnergyMismatch(id, expected, catalog);
    }
}
