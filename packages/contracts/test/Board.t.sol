// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {GameFixture} from "./GameFixture.sol";
import {Board} from "../src/Board.sol";
import {Shop} from "../src/Shop.sol";
import {EconomyConfig} from "../src/EconomyConfig.sol";

contract BoardTest is GameFixture {
    uint16 internal constant BERRY = 3;
    uint16 internal constant COTTON = 4;
    uint16 internal constant TICKET_RAINY = 99;
    uint16 internal constant RAIN_BARREL = 81;
    uint32 internal a;
    uint256 internal t; // via-ir caches block.timestamp across vm.warp, so time is tracked here

    function setUp() public override {
        super.setUp();
        a = _claim(alice, FARMER);
        t = block.timestamp;
    }

    function _warp(uint256 dt) internal {
        t += dt;
        vm.warp(t);
    }

    function _deliver(address who, uint8 slot) internal returns (Board.Order memory o) {
        o = board.boardOf(characters(who))[slot];
        _give(who, o.item, o.qty);
        vm.prank(who);
        board.deliver(slot, o.item, o.qty);
    }

    function characters(address who) internal view returns (uint32) {
        return chars.charOf(who);
    }

    // ------------------------------------------------------------------ Notice Board

    function test_firstOrderIsTocksAndPaysAtMaxMultiplier() public {
        Board.Order[9] memory b = board.boardOf(a);
        assertEq(b[0].item, WHEAT);
        assertEq(b[0].qty, 2);
        assertEq(b[0].bBps, 10_000, "Tock's order has no bonus");
        assertGt(b[1].item, 0, "plus one regular order");
        assertEq(b[2].item, 0, "the next one comes in 4.8h");

        _give(alice, WHEAT, 2);
        uint256 marks = items.inventoryOf(alice, MARKS);
        vm.prank(alice);
        board.deliver(0, WHEAT, 2);
        assertEq(items.inventoryOf(alice, MARKS) - marks, 6_000 * 15_000 / 10_000, "2 x 3E x m 1.5 (no demand yet)");
        assertEq(board.ordersDelivered(a), 1);
        assertEq(chars.character(a).farmXp, 3_000, "0.5 x E");
        assertEq(board.boardOf(a)[0].item, 0, "slot is empty until the next refill");
    }

    function test_deliverMustMatchWhatTheKeeperSaw() public {
        _give(alice, WHEAT, 3);
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(Board.WrongOrder.selector, 0, WHEAT, 2));
        board.deliver(0, WHEAT, 3);
        vm.expectRevert(abi.encodeWithSelector(Board.EmptySlot.selector, 4));
        board.deliver(4, WHEAT, 2);
        vm.stopPrank();
    }

    function test_refillsOnePer4h48UpToTheSlotCount() public {
        _warp(17_280);
        assertGt(board.boardOf(a)[2].item, 0, "third order after 4.8h");
        _warp(30 days);
        Board.Order[9] memory b = board.boardOf(a);
        assertEq(b[3].item, 0, "Rank 1 has 3 slots, however long the Keeper was away");
        vm.prank(project);
        board.grantSilver(a, uint40(t + 30 days));
        _warp(17_280);
        assertGt(board.boardOf(a)[3].item, 0, "Silver contributor: +1 slot");
    }

    function test_alwaysOneOrderOfYourOwnProfession() public {
        _deliver(alice, 0); // Tock's wheat
        _deliver(alice, 1);
        _warp(17_280 * 3);
        Board.Order[9] memory b = board.boardOf(a);
        bool own;
        for (uint256 i; i < 3; ++i) {
            if (b[i].item == WHEAT || b[i].item == BERRY || b[i].item == COTTON) own = true;
        }
        assertTrue(own, "a Farmer always gets a Farmer order");
    }

    function test_orderSizeAndBonusStayInRange() public {
        for (uint256 i; i < 20; ++i) {
            Board.Order memory o = _deliver(alice, 1);
            uint256 e = uint256(reg.item(o.item).energyMilli) * o.qty;
            assertGe(o.bBps, 10_000);
            assertLe(o.bBps, 12_000);
            assertLe(e, 12_900 + reg.item(o.item).energyMilli, "Rank 1: 8.6-12.9E");
            _warp(17_280);
        }
    }

    function test_multiplierFallsWithDeliveriesAndRecovers() public {
        assertEq(board.multiplierBps(WHEAT), 15_000, "nothing delivered yet: 1.5");
        _deliver(alice, 0); // 2 wheat in a valley of one active Keeper: far above the ~0.44/day target
        assertEq(board.multiplierBps(WHEAT), 6_000, "flooded: clamped at 0.6");
        _warp(10 days);
        assertEq(board.multiplierBps(WHEAT), 15_000, "demand decays with a 24h half-life");
    }

    function test_rerollCostsTheFeeAndSkipsBulkAndEvent() public {
        uint256 marks = items.inventoryOf(alice, MARKS);
        vm.prank(alice);
        board.reroll(1);
        assertEq(marks - items.inventoryOf(alice, MARKS), 15_000);
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(Board.CannotReroll.selector, 2));
        board.reroll(2); // empty
        vm.expectRevert(abi.encodeWithSelector(Board.CannotReroll.selector, 6));
        board.reroll(6); // Quartermaster slot
        vm.stopPrank();
    }

    function test_quartermasterAfterGrandBarn() public {
        assertEq(board.boardOf(a)[6].item, 0);
        uint256 effect = game.EFFECT_QUARTERMASTER();
        vm.prank(project);
        game.unlockEffect(effect);
        Board.Order memory o = board.boardOf(a)[6];
        uint256 e = uint256(reg.item(o.item).energyMilli) * o.qty;
        assertGe(e + reg.item(o.item).energyMilli, 60_000);
        assertLe(e, 120_000 + reg.item(o.item).energyMilli);
        _deliver(alice, 6);
        assertEq(board.boardOf(a)[6].item, 0, "one a day");
        _warp(1 days);
        assertGt(board.boardOf(a)[6].item, 0);
    }

    function test_eventOrdersPayFestivalTicketsAndLapse() public {
        vm.prank(mayor);
        cfg.scheduleEvent(1, uint40(t), bytes32(0)); // Rainy Week, from the deployed catalog

        Board.Order memory o = board.boardOf(a)[7];
        assertGt(o.item, 0, "two event orders while the event runs");
        uint256 e = uint256(reg.item(o.item).energyMilli) * o.qty;
        assertApproxEqAbs(e, 20_000, reg.item(o.item).energyMilli, "about 20E");
        uint256 marks = items.inventoryOf(alice, MARKS);
        _deliver(alice, 7);
        assertEq(items.inventoryOf(alice, TICKET_RAINY), e / 1000, "one ticket per E");
        assertEq(items.inventoryOf(alice, MARKS), marks, "event orders pay tickets, not Marks");

        _give(alice, TICKET_RAINY, 60 - e / 1000);
        vm.prank(alice);
        shop.eventShopBuy();
        assertEq(items.inventoryOf(alice, RAIN_BARREL), 1, "60 tickets: one Rain Barrel");
        assertEq(items.inventoryOf(alice, TICKET_RAINY), 0);
        _warp(7 days);
        assertEq(board.boardOf(a)[8].item, 0, "event orders lapse with the event");
        _give(alice, TICKET_RAINY, 60);
        vm.prank(alice);
        vm.expectRevert(Shop.NoEvent.selector);
        shop.eventShopBuy(); // and so do its tickets
    }

    function test_poolIsAppendOnlyAndDirectorWeightsSync() public {
        uint16[] memory ids = new uint16[](1);
        uint16[] memory w = new uint16[](1);
        uint8[] memory r = new uint8[](1);
        (ids[0], w[0]) = (WHEAT, 10_000);
        vm.prank(admin); // the order pool pays Marks, so only the timelock may extend it
        vm.expectRevert(abi.encodeWithSelector(Board.BadPoolItem.selector, WHEAT));
        board.addPoolItems(ids, w, r); // already in the pool
        vm.prank(alice);
        vm.expectRevert();
        board.addPoolItems(ids, w, r);

        // the NPC Director raises wheat; after a sync the board reads the new weight without calling EconomyConfig
        vm.prank(guardian);
        cfg.setGuardMode(EconomyConfig.GuardMode.LIVE);
        uint32[] memory ws = new uint32[](1);
        ws[0] = 11_000;
        vm.prank(mayor);
        cfg.proposeOrderWeights(ids, ws, bytes32(0));
        board.syncWeights();
        assertEq(cfg.orderWeight(WHEAT), 11_000);
        assertGt(board.boardOf(a)[1].item, 0, "boards still fill after a sync");
    }

    // ------------------------------------------------------------------ Shop

    function test_npcShopCeilingAndCollectorFloorCap() public {
        uint256 marks = items.inventoryOf(alice, MARKS);
        vm.prank(alice);
        shop.npcBuy(WHEAT, 2);
        assertEq(marks - items.inventoryOf(alice, MARKS), 2 * 3_000 * 2, "c = 2.0 x E");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Shop.NotSoldHere.selector, BREAD));
        shop.npcBuy(BREAD, 1);

        _give(alice, WHEAT, 100);
        vm.prank(alice);
        uint256 sold = shop.npcSell(WHEAT, 100);
        assertEq(sold, 55, "f = 0.3 x 3E = 0.9 Marks each, 50 Marks a day");
        (uint256 soldToday,) = shop.buyerOf(characters(alice));
        assertEq(soldToday, 55 * 900, "buyerOf shows today's collector sales");
        vm.prank(alice);
        vm.expectRevert(Shop.FloorCapReached.selector);
        shop.npcSell(WHEAT, 1);
        _warp(1 days);
        (soldToday,) = shop.buyerOf(characters(alice));
        assertEq(soldToday, 0, "a new day starts from zero");
        vm.prank(alice);
        shop.npcSell(WHEAT, 1);
    }

    function test_pimSellsThreeDecorOncePerWeek() public {
        uint16[3] memory offer = shop.pimOffer();
        assertTrue(offer[0] != offer[1] && offer[1] != offer[2] && offer[0] != offer[2]);
        _give(alice, MARKS, 1_000_000);
        uint256 marks = items.inventoryOf(alice, MARKS);
        vm.prank(alice);
        shop.pimBuy(offer[0]);
        assertEq(marks - items.inventoryOf(alice, MARKS), uint256(reg.item(offer[0]).energyMilli) * 25 / 10);
        (, uint8 bought) = shop.buyerOf(characters(alice));
        assertEq(bought, 1, "offer 0 bought this week");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Shop.NotOffered.selector, offer[0]));
        shop.pimBuy(offer[0]);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Shop.NotOffered.selector, WHEAT));
        shop.pimBuy(WHEAT);
        _warp(7 days);
        (, bought) = shop.buyerOf(characters(alice));
        assertEq(bought, 0, "a new week starts empty");
        uint16[3] memory next = shop.pimOffer();
        vm.prank(alice);
        shop.pimBuy(next[0]);
    }
}
