// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {ItemRegistry} from "../src/ItemRegistry.sol";
import {RecipeBook} from "../src/RecipeBook.sol";
import {IItemRegistry} from "../src/interfaces/IItemRegistry.sol";

/// @dev Loads the real catalog (packages/catalog/out/deploy-catalog.json, from generate.mts) the way the deploy
///      script will, then checks that bad data is rejected. Regenerate the JSON after any catalog change.
contract CatalogTest is Test {
    ItemRegistry internal reg;
    RecipeBook internal book;
    address internal admin = makeAddr("admin");

    // ids from items.json / recipes.json
    uint16 internal constant WHEAT = 2;
    uint16 internal constant FLOUR = 20;
    uint16 internal constant NAILS = 33;
    uint16 internal constant COPPER_HOE = 36;
    uint16 internal constant BREAD = 49;
    uint16 internal constant CRATE = 63;
    uint16 internal constant RUBY = 70;
    uint16 internal constant RECIPE_SCROLL = 80;
    uint16 internal constant SCROLL_DYE = 89;
    uint16 internal constant R_FLOUR = 1;
    uint16 internal constant R_DYE = 4;
    uint16 internal constant R_NAILS = 14;

    RecipeBook.Recipe[] internal recipes;

    function setUp() public {
        string memory json = vm.readFile(string.concat(vm.projectRoot(), "/../catalog/out/deploy-catalog.json"));
        (IItemRegistry.Item[] memory items, IItemRegistry.Details[] memory details) =
            abi.decode(vm.parseJsonBytes(json, ".itemsAbi"), (IItemRegistry.Item[], IItemRegistry.Details[]));
        RecipeBook.Recipe[] memory rs = abi.decode(vm.parseJsonBytes(json, ".recipesAbi"), (RecipeBook.Recipe[]));
        (uint8[] memory dProf, uint16[] memory dItem, uint32[] memory dPpm) =
            abi.decode(vm.parseJsonBytes(json, ".dropsAbi"), (uint8[], uint16[], uint32[]));

        reg = new ItemRegistry(admin, admin);
        book = new RecipeBook(admin, admin, reg);
        vm.startPrank(admin);
        reg.addItems(1, items, details);
        for (uint256 i; i < dItem.length; ++i) {
            reg.addDrop(dProf[i], dItem[i], dPpm[i]);
        }
        vm.stopPrank();
        for (uint256 i; i < rs.length; ++i) {
            recipes.push(rs[i]);
        }
    }

    function _addAll() internal {
        vm.prank(admin);
        book.addRecipes(1, recipes);
    }

    function _try(uint16 firstId, RecipeBook.Recipe memory r) internal {
        RecipeBook.Recipe[] memory one = new RecipeBook.Recipe[](1);
        one[0] = r;
        vm.prank(admin);
        book.addRecipes(firstId, one);
    }

    // ------------------------------------------------------------------ the real catalog

    function test_fullCatalogLoadsWithEnergyChecked() public {
        _addAll();
        assertEq(reg.itemCount(), 106);
        assertEq(book.recipeCount(), 52);
        assertEq(reg.item(BREAD).energyMilli, 21_000, "ECONOMY 3: Bread = 21E");
        assertEq(reg.item(FLOUR).energyMilli, 10_000);
        assertEq(reg.item(NAILS).energyMilli, 3_400, "fractional E survives");
        assertEq(reg.item(RUBY).energyMilli, 1_515_151, "rare E = 5E / 0.33%");
        assertEq(reg.details(WHEAT).cycleSec, 14_400);
        assertEq(reg.details(BREAD).restoreBps, 7_000);
        assertEq(reg.details(COPPER_HOE).durability, 100);
        assertEq(reg.item(COPPER_HOE).profession, 1, "hoe belongs to the Farmer");
        assertEq(reg.details(CRATE).storageSlots, 4);
        assertEq(book.recipeOf(FLOUR), R_FLOUR);
        assertEq(book.recipeOfScroll(SCROLL_DYE), R_DYE);
        assertEq(book.recipe(R_NAILS).outQty, 5);
        assertEq(reg.drops(2).length, 4, "Miner: ruby, sapphire, emerald, any scroll");
        assertEq(reg.drops(1)[1].item, RECIPE_SCROLL);
    }

    // ------------------------------------------------------------------ RecipeBook rejects bad data

    function test_rejectsWrongEnergy() public {
        RecipeBook.Recipe memory r = recipes[R_FLOUR - 1];
        r.inQty[0] = 2; // Flour from 2 Wheat would be cheaper than its catalog E
        vm.expectRevert(abi.encodeWithSelector(RecipeBook.EnergyMismatch.selector, 1, 7_000, 10_000));
        _try(1, r);
    }

    function test_oneRecipePerOutput() public {
        _addAll();
        vm.expectRevert(abi.encodeWithSelector(RecipeBook.InvalidRecipe.selector, 53));
        _try(53, recipes[R_FLOUR - 1]); // a second (later, maybe cheaper) recipe for Flour
    }

    function test_rejectsMalformedInputs() public {
        RecipeBook.Recipe memory r = recipes[R_FLOUR - 1];
        r.inItems[1] = WHEAT; // duplicate input
        r.inQty[1] = 1;
        vm.expectRevert(abi.encodeWithSelector(RecipeBook.InvalidRecipe.selector, 1));
        _try(1, r);
        r = recipes[R_FLOUR - 1];
        r.inItems[2] = BREAD; // gap at index 1
        r.inQty[2] = 1;
        vm.expectRevert(abi.encodeWithSelector(RecipeBook.InvalidRecipe.selector, 1));
        _try(1, r);
        r = recipes[R_FLOUR - 1];
        r.inItems[0] = 1; // Marks as an input
        vm.expectRevert(abi.encodeWithSelector(RecipeBook.InvalidRecipe.selector, 1));
        _try(1, r);
        r = recipes[R_FLOUR - 1];
        r.inQty[0] = 0;
        vm.expectRevert(abi.encodeWithSelector(RecipeBook.InvalidRecipe.selector, 1));
        _try(1, r);
    }

    function test_scrollRules() public {
        RecipeBook.Recipe memory r = recipes[R_NAILS - 1];
        r.scroll = SCROLL_DYE; // Nails is locked by Rank 8: no scroll allowed
        vm.expectRevert(abi.encodeWithSelector(RecipeBook.InvalidRecipe.selector, 1));
        _try(1, r);
        r = recipes[R_FLOUR - 1];
        r.scroll = BREAD; // not a scroll item
        vm.expectRevert(abi.encodeWithSelector(RecipeBook.InvalidRecipe.selector, 1));
        _try(1, r);
        r = recipes[R_FLOUR - 1];
        r.profession = 0; // a processing station belongs to one profession
        vm.expectRevert(abi.encodeWithSelector(RecipeBook.InvalidRecipe.selector, 1));
        _try(1, r);
        r = recipes[R_FLOUR - 1];
        r.sourceValue = 3; // a START recipe can't carry a level
        vm.expectRevert(abi.encodeWithSelector(RecipeBook.InvalidRecipe.selector, 1));
        _try(1, r);
    }

    function test_idsAreExplicit() public {
        vm.expectRevert(abi.encodeWithSelector(RecipeBook.IdMismatch.selector, 1, 2));
        _try(2, recipes[0]);
        vm.expectRevert(abi.encodeWithSelector(RecipeBook.UnknownRecipe.selector, 1));
        book.recipe(1);
    }

    // ------------------------------------------------------------------ ItemRegistry class data and drops

    function test_detailsMustMatchClass() public {
        IItemRegistry.Item[] memory one = new IItemRegistry.Item[](1);
        IItemRegistry.Details[] memory d = new IItemRegistry.Details[](1);
        one[0] = reg.item(BREAD);
        d[0] = reg.details(BREAD);
        d[0].restoreBps = 10_000; // food restoring its own energy = perpetual motion
        _rejectItem(one, d);
        d[0] = reg.details(BREAD);
        d[0].cycleSec = 60; // gather data on a non-T0
        _rejectItem(one, d);
        one[0] = reg.item(COPPER_HOE);
        d[0] = reg.details(COPPER_HOE);
        one[0].stack = 10; // tools stack 5
        _rejectItem(one, d);
        one[0] = reg.item(WHEAT);
        d[0] = reg.details(WHEAT);
        d[0].cycleSec = 0; // T0 without a cycle
        _rejectItem(one, d);
        d[0] = reg.details(WHEAT);
        d[0].unlockKind = 1; // level unlock without a level
        _rejectItem(one, d);
        one[0] = reg.item(FLOUR);
        d[0] = reg.details(FLOUR);
        d[0].charm = 3; // charm only on decor and T3 showpieces
        _rejectItem(one, d);
    }

    function _rejectItem(IItemRegistry.Item[] memory one, IItemRegistry.Details[] memory d) internal {
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidItem.selector, 107));
        reg.addItems(107, one, d);
    }

    function test_dropRules() public {
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidDrop.selector, RUBY));
        reg.addDrop(2, RUBY, 3300); // already in the Miner table
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidDrop.selector, RUBY));
        reg.addDrop(1, RUBY, 5000); // E no longer matches the chance
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidDrop.selector, WHEAT));
        reg.addDrop(1, WHEAT, 1_666_666); // a raw crop is never a rare drop
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidDrop.selector, RUBY));
        reg.addDrop(7, RUBY, 3300); // room for 6 professions
        reg.addDrop(1, RUBY, 3300); // the same chance in another table is fine
        vm.stopPrank();
        assertEq(reg.drops(1).length, 3);
    }
}
