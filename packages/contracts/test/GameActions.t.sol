// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {GameFixture} from "./GameFixture.sol";
import {GameActions} from "../src/GameActions.sol";
import {Workshop} from "../src/Workshop.sol";
import {EconomyConfig} from "../src/EconomyConfig.sol";
import {CharacterRegistry} from "../src/CharacterRegistry.sol";
import {GameItems} from "../src/GameItems.sol";

contract GameActionsTest is GameFixture {
    uint32 internal a;
    uint16 internal constant PROF_LEVEL_RECIPE = 3; // Seed Oil: Farmer level 8

    function setUp() public override {
        super.setUp();
        a = _claim(alice, FARMER);
    }

    // ------------------------------------------------------------------ claim

    function test_claimGivesStarterKit() public view {
        assertEq(game.emberOf(a), 100_000);
        assertEq(game.charState(a).workSlots, 6);
        GameActions.Tool memory t = game.toolOf(a, FARMER);
        assertEq(t.item, COPPER_HOE);
        assertEq(t.durability, 100);
        assertEq(items.inventoryOf(alice, BREAD), 3);
        assertEq(items.inventoryOf(alice, MARKS), 50_000, "50 Marks in milli-Marks");
        assertEq(game.toolOf(a, MINER).item, 0, "only the profession's own tool");
    }

    function test_claimOncePerAgentId() public {
        vm.prank(alice);
        vm.expectRevert(CharacterRegistry.AlreadyClaimed.selector);
        game.claim(FARMER);
        vm.prank(makeAddr("nobody"));
        vm.expectRevert(CharacterRegistry.NoAgentId.selector);
        game.claim(FARMER);
    }

    // ------------------------------------------------------------------ the tutorial's first session

    function test_firstSessionHarvestCraftEat() public {
        _startAll(alice, 6, WHEAT);
        assertEq(game.emberOf(a), 64_000, "6 x 2 x 3E");
        assertEq(game.slotOf(a, 0).readyAt, block.timestamp + 120, "first cycle is 2 minutes");
        assertEq(game.slotOf(a, 0).yieldMilli, 2_095, "2 x Copper 1.0 x level-1 1.0476");
        CharacterRegistry.Character memory ch = chars.character(a);
        assertEq(ch.farmXp, 39_600, "XP = Ember spent, +10% Hearth on the day's first batch");
        assertEq(ch.profXp[0], 39_600);

        vm.warp(block.timestamp + 120);
        _collectAll(alice, 6);
        assertEq(items.inventoryOf(alice, WHEAT), 12);
        assertEq(game.gatherCount(a, WHEAT), 12);
        assertEq(game.carryMilli(a, WHEAT), 570, "fractions carry over, nothing is lost");

        vm.startPrank(alice);
        workshop.craft(R_FLOUR, 1);
        game.eat(BREAD, 1);
        vm.stopPrank();
        assertEq(items.inventoryOf(alice, FLOUR), 1);
        assertEq(workshop.craftCount(a, R_FLOUR), 1);
        assertEq(game.mealsEaten(a, BREAD), 1);
        assertEq(items.inventoryOf(alice, BREAD), 2);
        assertEq(chars.character(a).farmXp, 39_600 + 1_000, "processing XP = Ember, no Hearth twice");
    }

    function test_laterCyclesUseCatalogTimeAndStrictCollect() public {
        _startAll(alice, 1, WHEAT);
        vm.warp(block.timestamp + 120);
        vm.prank(alice);
        game.work(_op(0, 3, WHEAT)); // collect + start again
        assertEq(game.slotOf(a, 0).readyAt, block.timestamp + 14_400, "wheat: 4h");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(GameActions.NotReady.selector, 0));
        game.work(_op(0, 1, 0));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(GameActions.SlotBusy.selector, 0));
        game.work(_op(0, 2, WHEAT));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(GameActions.BadSlot.selector, 6));
        game.work(_op(6, 2, WHEAT));
    }

    function test_startWithoutEmberIsSkippedNotReverted() public {
        _give(alice, FLOUR, 196);
        vm.prank(alice);
        workshop.craft(R_BREAD, 98); // 98 Ember: 2 left, a wheat start costs 6
        GameActions.WorkOp[] memory ops = new GameActions.WorkOp[](2);
        ops[0] = GameActions.WorkOp(0, 2, WHEAT);
        ops[1] = GameActions.WorkOp(1, 2, WHEAT);
        vm.expectEmit(address(game));
        emit GameActions.ActionSkipped(a, 0, WHEAT);
        vm.prank(alice);
        game.work(ops);
        assertEq(game.slotOf(a, 0).item, 0, "nothing started, nothing charged");
        assertEq(game.slotOf(a, 1).item, 0);
        assertEq(game.emberOf(a), 2_000);
    }

    function test_gatherRules() public {
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(GameActions.CannotGather.selector, CARROT));
        game.work(_op(0, 2, CARROT)); // Farmer level 3
        vm.expectRevert(abi.encodeWithSelector(GameActions.CannotGather.selector, STONE));
        game.work(_op(0, 2, STONE)); // another profession's resource
        vm.expectRevert(abi.encodeWithSelector(GameActions.CannotGather.selector, FLOUR));
        game.work(_op(0, 2, FLOUR)); // not a raw resource
        vm.stopPrank();
    }

    function test_overloadedPackBlocksStartButNotCollect() public {
        _startAll(alice, 1, WHEAT);
        _give(alice, STONE, 99 * 17); // 17 full stacks > 16 Pack slots
        vm.warp(block.timestamp + 120);
        _collectAll(alice, 1); // incoming items are never refused
        assertEq(items.inventoryOf(alice, WHEAT), 2);
        vm.prank(alice);
        vm.expectRevert(GameActions.PackOverloaded.selector);
        game.work(_op(1, 2, WHEAT));
        vm.prank(alice);
        workshop.discard(STONE, 99 * 3);
        vm.prank(alice);
        game.work(_op(1, 2, WHEAT));
    }

    function test_toolWearAndBrokenToolHalvesYield() public {
        _startAll(alice, 1, WHEAT);
        assertEq(game.toolOf(a, FARMER).durability, 99);
        uint256 t = block.timestamp + 120;
        for (uint256 i; i < 99; ++i) {
            vm.warp(t);
            vm.prank(alice);
            game.work(_op(0, 3, WHEAT));
            t += 4 hours;
        }
        assertEq(game.toolOf(a, FARMER).durability, 0);
        vm.warp(t);
        vm.prank(alice);
        game.work(_op(0, 3, WHEAT));
        uint256 lvlYield = 2_000 * uint256(5_000) / 10_000; // 0.5x before the level bonus
        assertGt(game.slotOf(a, 0).yieldMilli, lvlYield);
        assertLt(game.slotOf(a, 0).yieldMilli, lvlYield * 3 / 2, "broken tool: 0.5x");
    }

    // ------------------------------------------------------------------ craft

    function test_craftRules() public {
        _give(alice, STONE, 3);
        _give(alice, COPPER_INGOT, 1);
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(Workshop.WrongStation.selector, R_CUT_STONE));
        workshop.craft(R_CUT_STONE, 1); // Miner processing
        vm.expectRevert(abi.encodeWithSelector(Workshop.RecipeLocked.selector, R_NAILS));
        workshop.craft(R_NAILS, 1); // Farm Rank 8
        vm.expectRevert(abi.encodeWithSelector(GameItems.InsufficientBalance.selector, WHEAT, 0, 3));
        workshop.craft(R_FLOUR, 1);
        vm.expectRevert(Workshop.BadAmount.selector);
        workshop.craft(R_FLOUR, 0);
        vm.stopPrank();
    }

    function test_learnedAndLevelLockedRecipes() public {
        // Dye (id 4) is a quest reward: locked until CharacterRegistry records it
        _give(alice, 3, 3);
        _give(alice, CARROT, 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Workshop.RecipeLocked.selector, 4));
        workshop.craft(4, 1);
        vm.startPrank(admin);
        chars.grantRole(chars.WRITER_ROLE(), admin);
        chars.learn(a, 4);
        vm.stopPrank();
        vm.prank(alice);
        workshop.craft(4, 1);
        assertEq(workshop.craftCount(a, 4), 1);
        // a profession-level recipe needs that profession's level, not Farm Rank
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Workshop.RecipeLocked.selector, PROF_LEVEL_RECIPE));
        workshop.craft(PROF_LEVEL_RECIPE, 1);
    }

    function test_workshopPause() public {
        vm.prank(guardian);
        workshop.pause(true);
        _give(alice, WHEAT, 3);
        vm.prank(alice);
        vm.expectRevert();
        workshop.craft(R_FLOUR, 1);
        vm.prank(guardian);
        workshop.pause(false);
        vm.prank(alice);
        workshop.craft(R_FLOUR, 1);
    }

    function test_workbenchCraftGivesFarmXpOnly() public {
        _give(alice, FLOUR, 2);
        uint64 before = chars.character(a).farmXp;
        vm.prank(alice);
        workshop.craft(R_BREAD, 1);
        assertEq(items.inventoryOf(alice, BREAD), 4);
        assertEq(chars.character(a).farmXp - before, 21_000 / 5, "0.2 x E of the output");
        assertEq(chars.character(a).profXp[0], 0);
    }

    function test_craftNeedsEmber() public {
        _give(alice, FLOUR, 200);
        vm.prank(alice);
        vm.expectRevert(GameActions.NotEnoughEmber.selector);
        workshop.craft(R_BREAD, 101); // 101 Ember
    }

    function test_waterPowerCarriesFractions() public {
        uint256 effect = game.EFFECT_WATER_POWER();
        vm.prank(project);
        game.unlockEffect(effect);
        _give(alice, WHEAT, 30);
        vm.prank(alice);
        workshop.craft(R_FLOUR, 10);
        assertEq(items.inventoryOf(alice, FLOUR), 11, "+10% water power");
        vm.prank(alice);
        vm.expectRevert();
        game.unlockEffect(1);
        vm.prank(alice);
        vm.expectRevert(); // only modules spend Ember on a farmhand's behalf
        game.spendEmber(a, 1);
    }

    // ------------------------------------------------------------------ food

    function test_eatRespectsDailyCapAndStopsEarly() public {
        _startAll(alice, 6, WHEAT); // 64 Ember
        _give(alice, BREAD, 10);
        vm.prank(alice);
        game.eat(BREAD, 10);
        assertEq(game.emberOf(a), 100_000, "Ember is full: 36 Ember used of the 45 daily cap");
        assertEq(items.inventoryOf(alice, BREAD), 13 - 3, "3 breads (14.7 each), not 10");
        vm.prank(alice);
        vm.expectRevert(GameActions.NothingToRestore.selector);
        game.eat(BREAD, 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(GameActions.NotFood.selector, WHEAT));
        game.eat(WHEAT, 1);
    }

    // ------------------------------------------------------------------ tools

    function test_equipAndRepair() public {
        _give(alice, IRON_HOE, 1);
        vm.prank(alice);
        game.equip(IRON_HOE);
        GameActions.Tool memory t = game.toolOf(a, FARMER);
        assertEq(t.item, IRON_HOE);
        assertEq(items.inventoryOf(alice, IRON_HOE), 0, "the tool item is burned into the slot");

        _give(alice, REPAIR_KIT, 2);
        vm.prank(alice);
        game.repair(FARMER);
        t = game.toolOf(a, FARMER);
        assertEq(t.maxDurability, t.durability, "already full: capped at the worn maximum");
        assertEq(uint256(t.maxDurability), uint256(150) * 9 / 10);
        assertEq(items.inventoryOf(alice, MARKS), 50_000 - 8_000, "repair fee");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(GameActions.NotATool.selector, BREAD));
        game.equip(BREAD);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(GameActions.NoTool.selector, MINER));
        game.repair(MINER);
    }

    function test_discardNeverMarks() public {
        vm.prank(alice);
        vm.expectRevert(Workshop.BadAmount.selector);
        workshop.discard(MARKS, 1);
        vm.prank(alice);
        workshop.discard(BREAD, 3);
        assertEq(items.inventoryOf(alice, BREAD), 0);
    }

    // ------------------------------------------------------------------ Golden Seed

    function test_goldenSeed() public {
        uint32 b = _claim(bob, MINER);
        _give(bob, GOLDEN_SEED, 1);
        vm.prank(bob);
        vm.expectRevert(GameActions.NotFarmer.selector);
        game.plantGoldenSeed(0);
        _give(alice, GOLDEN_SEED, 1);
        vm.prank(alice);
        game.plantGoldenSeed(0);
        vm.warp(block.timestamp + 1 days);
        _collectAll(alice, 1);
        assertEq(items.inventoryOf(alice, GOLDEN_PUMPKIN), 1);
        vm.prank(alice);
        game.work(_op(0, 2, WHEAT));
        assertEq(game.slotOf(a, 0).readyAt, block.timestamp + 14_400, "no second 2-minute first cycle");
        assertEq(items.inventoryOf(alice, GOLDEN_SEED), 0);
        assertGt(b, a);
    }

    // ------------------------------------------------------------------ catch-up and effects

    function test_freshEmberBelowMedian() public {
        vm.prank(guardian);
        cfg.setGuardMode(EconomyConfig.GuardMode.LIVE);
        uint256 t = block.timestamp; // via-ir caches block.timestamp across vm.warp, so track time explicitly
        for (uint32 m = 4; m <= 10; m += 3) {
            EconomyConfig.Param[] memory ps = new EconomyConfig.Param[](1);
            uint32[] memory vs = new uint32[](1);
            ps[0] = EconomyConfig.Param.MEDIAN_RANK;
            vs[0] = m;
            vm.prank(mayor);
            cfg.propose(ps, vs, bytes32(0));
            t += 1 days;
            vm.warp(t);
        }
        _startAll(alice, 1, WHEAT); // Rank 1 < 10 − 5
        assertEq(chars.character(a).farmXp, 6_000 * 16_000 / 10_000, "+50% Fresh Ember, +10% Hearth");
    }

    function test_projectBonusesAreDataAndOnlyGrow() public {
        uint8 cycle = game.BONUS_PROF_CYCLE();
        uint8 region = game.BONUS_REGION_CYCLE();
        uint8 yield_ = game.BONUS_PROF_YIELD();
        vm.startPrank(project);
        game.addGatherBonus(cycle, FARMER, 500); // Grand Barn: crops grow 5% faster
        game.addGatherBonus(region, 1, 1_500); // Highland Road: Silverfell 15% faster (no effect on Loamwick wheat)
        game.addGatherBonus(yield_, FARMER, 1_000); // a future project: +10% Farmer yield
        game.addGatherBonus(cycle, FARMER, 9_000); // past −50%: clamped, never reverted
        assertEq(game.gatherBonus(cycle, FARMER), 5_000);
        vm.expectRevert(GameActions.BadAmount.selector);
        game.addGatherBonus(3, FARMER, 1); // unknown kind
        vm.stopPrank();
        vm.prank(alice);
        vm.expectRevert();
        game.addGatherBonus(cycle, FARMER, 1);

        _startAll(alice, 1, WHEAT);
        assertEq(uint256(game.slotOf(a, 0).yieldMilli), uint256(2_095) * 11 / 10, "+10% yield");
        vm.warp(block.timestamp + 120);
        vm.prank(alice);
        game.work(_op(0, 3, WHEAT));
        assertEq(game.slotOf(a, 0).readyAt, block.timestamp + 14_400 / 2, "Farmer cycles -50% at the cap, region 0 untouched");
    }

    // ------------------------------------------------------------------ admin

    function test_pauseAndUpgradeAreGuarded() public {
        vm.prank(guardian);
        game.pause(true);
        vm.prank(alice);
        vm.expectRevert();
        game.work(_op(0, 2, WHEAT));
        vm.prank(guardian);
        game.pause(false);

        vm.prank(alice);
        vm.expectRevert(); // only the timelock (admin) may upgrade
        game.upgradeToAndCall(address(cfg), "");
        vm.expectRevert();
        game.initialize(alice, alice);
    }
}
