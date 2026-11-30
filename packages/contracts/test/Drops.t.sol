// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {GameFixture} from "./GameFixture.sol";
import {GameActions} from "../src/GameActions.sol";
import {Drops} from "../src/Drops.sol";
import {RandomnessRouter, IVRFV2PlusWrapper} from "../src/RandomnessRouter.sol";
import {IItemRegistry} from "../src/interfaces/IItemRegistry.sol";
import {ItemRegistry} from "../src/ItemRegistry.sol";

contract DropsTest is GameFixture {
    uint256 internal constant FEE = 1.6e13; // MockWrapper price
    uint32 internal a;
    uint256 internal t;

    function setUp() public override {
        super.setUp();
        a = _claim(alice, FARMER);
        vm.deal(alice, 1 ether);
        t = 1_800_000_000;
        _startAll(alice, 6, WHEAT);
        t += 120;
        vm.warp(t);
    }

    function _collect(uint256 value) internal {
        GameActions.WorkOp[] memory ops = new GameActions.WorkOp[](6);
        for (uint8 i; i < 6; ++i) {
            ops[i] = GameActions.WorkOp(i, 3, WHEAT); // collect and replant
        }
        vm.prank(alice);
        game.work{value: value}(ops);
    }

    function _fulfill(uint256 requestId, uint256 word) internal {
        uint256[] memory w = new uint256[](1);
        w[0] = word;
        vm.prank(address(vrf));
        router.rawFulfillRandomWords(requestId, w);
    }

    /// @dev A VRF word whose first roll (collect 0, table entry j) lands under `ppm` × bonus.
    function _wordHitting(uint256 j, uint256 chance) internal pure returns (uint256 w) {
        w = 1;
        while (uint256(keccak256(abi.encode(w, uint256(0), j))) % 1e6 >= chance) ++w;
    }

    function test_paidHarvestQueuesARollAndRefundsTheRest() public {
        uint256 before = alice.balance;
        uint256 level = chars.profLevel(a, FARMER); // the snapshot uses the level at collect time
        _collect(1e15);
        assertEq(before - alice.balance, FEE, "exactly the VRF fee; the rest comes back");
        Drops.Pending[4] memory p = drops.pending(a);
        assertEq(p[0].collects, 6);
        assertEq(p[0].requestId, 1);
        assertEq(p[0].rareBps, 10_000 + 200 * level, "level bonus (1 + L/50), no event, drop scale 1.0");
        assertEq(address(drops).balance, 0, "Drops never keeps BNB");
    }

    function test_unpaidHarvestStillLandsWithoutARoll() public {
        vm.expectEmit(address(drops));
        emit Drops.RollSkipped(a, 6, 0);
        _collect(0);
        assertEq(items.inventoryOf(alice, WHEAT), 12);
        assertEq(drops.pending(a)[0].collects, 0);
        vm.prank(alice);
        vm.expectRevert(GameActions.UnexpectedValue.selector);
        game.work{value: FEE}(new GameActions.WorkOp[](0)); // nothing collected: no fee to take
    }

    function test_settleMintsRareFindAndFirstRareBadge() public {
        _collect(FEE);
        uint256 word = _wordHitting(0, 5_000); // Golden Seed: 0.5% before the level bonus
        _fulfill(1, word);
        assertFalse(chars.hasBadge(a, FIRST_RARE_BADGE));
        vm.prank(bob); // anyone may settle; drops go to the owner
        drops.settle(a);
        assertGe(items.inventoryOf(alice, GOLDEN_SEED), 1);
        assertTrue(chars.hasBadge(a, FIRST_RARE_BADGE), "Lucky Find");
        assertEq(drops.pending(a)[0].collects, 0, "settled once");
        drops.settle(a); // no-op
    }

    function test_scrollDropIsAnActualRecipeScroll() public {
        _collect(FEE);
        _fulfill(1, _wordHitting(1, 1_000)); // farmer table entry 1 = any Recipe Scroll, 0.1%
        vm.recordLogs();
        drops.settle(a);
        _assertScrollFound();
    }

    /// @dev A DropFound for one of the per-recipe scrolls (ids 89-98), never the "any scroll" placeholder.
    function _assertScrollFound() internal view {
        bytes32 sig = keccak256("DropFound(uint32,uint16)");
        bool found;
        Vm.Log[] memory logs = vm.getRecordedLogs(); // reading the logs clears them, so read once
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] != sig) continue;
            uint256 item = uint256(logs[i].topics[2]);
            assertTrue(item >= 89 && item <= 98, "a real Recipe Scroll");
            found = true;
        }
        assertTrue(found);
    }

    /// @dev Fills the Farmer table to MAX_DROPS with entries at `ppm`.
    function _fillTable(uint32 ppm) internal {
        uint16 first = reg.itemCount() + 1;
        uint256 extra = reg.MAX_DROPS() - reg.drops(FARMER).length;
        IItemRegistry.Item[] memory its = new IItemRegistry.Item[](extra);
        IItemRegistry.Details[] memory ds = new IItemRegistry.Details[](extra);
        for (uint256 i; i < extra; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast) E matches the chance
            its[i] = IItemRegistry.Item(uint32(reg.RARE_ACTION_MILLI_E() * 1e6 / ppm), 99, IItemRegistry.ItemClass.T1, 1, true, false);
        }
        vm.startPrank(owner);
        reg.addItems(first, its, ds);
        // forge-lint: disable-next-line(unsafe-typecast) test ids
        for (uint256 i; i < extra; ++i) reg.addDrop(FARMER, first + uint16(i), ppm);
        vm.stopPrank();
    }

    /// @dev The heaviest work call: 24 slots (the cap) collected while 4 fulfilled batches of 24 settle first.
    ///      Ember can replant ~16 Wheat a day, so the 24 are planted over two days and collected together.
    function _workGasAtFullSlots(uint32 ppm) internal returns (uint256 used, uint256 found) {
        _fillTable(ppm);
        vm.prank(address(home));
        game.setCapacity(a, 24, 0);
        _collectAll(alice, 6); // the 6 setUp slots, unpaid: no roll
        GameActions.WorkOp[] memory half = new GameActions.WorkOp[](12);
        GameActions.WorkOp[] memory all = new GameActions.WorkOp[](24);
        for (uint8 i; i < 24; ++i) all[i] = GameActions.WorkOp(i, 1, 0); // collect only
        for (uint256 r; r < 5; ++r) {
            for (uint8 h; h < 2; ++h) {
                t += 1 days;
                vm.warp(t);
                for (uint8 i; i < 12; ++i) half[i] = GameActions.WorkOp(h * 12 + i, 2, WHEAT);
                vm.prank(alice);
                game.work(half);
            }
            t += 1 days;
            vm.warp(t);
            uint256 wheat = items.inventoryOf(alice, WHEAT); // empty the Pack so it never caps the harvest
            vm.prank(admin);
            items.burn(alice, WHEAT, wheat);
            vm.recordLogs();
            vm.prank(alice);
            uint256 g = gasleft();
            game.work{value: FEE}(all);
            used = g - gasleft();
            if (r == 3) {
                for (uint256 k; k < 4; ++k) _fulfill(k + 1, uint256(keccak256(abi.encode(ppm, k)))); // all 4 wait, then land together
            }
        }
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) if (logs[i].topics[0] == Drops.DropFound.selector) ++found;
        Drops.Pending[4] memory p = drops.pending(a);
        assertEq(p[0].requestId, 5, "the 4 old batches settled in this call, the new one queued");
        assertEq(p[1].collects + p[2].collects + p[3].collects, 0);
    }

    function test_workGasAtFullSlotsCatalogChances() public {
        (uint256 used, uint256 found) = _workGasAtFullSlots(1_000); // 0.1% each, like the catalog's rares
        emit log_named_uint("work gas: 24 slots + settle 4x24x16, 0.1% drops", used);
        emit log_named_uint("  finds", found);
        assertLt(used, 2_500_000); // measured ~2.1M; with VRF on time only 1 batch waits (~1.05M)
        IItemRegistry.Item[] memory one = new IItemRegistry.Item[](1);
        one[0] = IItemRegistry.Item(5_000_000, 99, IItemRegistry.ItemClass.T1, 1, true, false); // valid at 0.1%
        uint16 next = reg.itemCount() + 1;
        vm.startPrank(owner);
        reg.addItems(next, one, new IItemRegistry.Details[](1));
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidDrop.selector, next));
        reg.addDrop(FARMER, next, 1_000); // entry 17: the table is full
        vm.stopPrank();
    }

    function test_workGasAtFullSlotsMaxChances() public {
        (uint256 used, uint256 found) = _workGasAtFullSlots(reg.MAX_DROP_PPM()); // 10% each: the worst the fences allow
        emit log_named_uint("work gas: 24 slots + settle 4x24x16, 10% drops", used);
        emit log_named_uint("  finds", found);
        assertLt(used, 6_000_000); // measured ~4.5M with ~150 mints: far below a BSC block
    }

    function test_unfulfilledWaitsAndQueueCapsAtFour() public {
        for (uint256 i; i < 4; ++i) {
            _collect(FEE);
            t += 4 hours;
            vm.warp(t);
        }
        uint256 before = alice.balance;
        _collect(FEE); // queue full: harvest lands, fee refunded
        assertEq(alice.balance, before, "no roll, no fee");
        assertEq(drops.pending(a)[3].requestId, 4);
        _fulfill(2, 123);
        t += 4 hours;
        vm.warp(t);
        _collect(FEE); // settles #2 first, which frees a slot
        assertEq(drops.pending(a)[1].requestId, 5);
    }

    /// @dev Four requests the oracle never answers: a day later they stop holding the queue, so rare finds resume.
    function test_unansweredRequestsFreeTheQueueAfterADay() public {
        for (uint256 i; i < 4; ++i) {
            _collect(FEE); // requests 1-4, four hours apart, never answered
            t += 4 hours;
            vm.warp(t);
        }
        uint256 before = alice.balance;
        _collect(FEE); // the oldest is 16 hours old: still waiting, so no roll
        assertEq(alice.balance, before, "queue full, fee refunded");
        t += 8 hours; // request 1 is now a day old
        vm.warp(t);
        _collect(FEE);
        assertEq(drops.pending(a)[0].requestId, 5, "a new roll took the stale entry");
        assertEq(alice.balance, before - FEE, "this roll was paid");
        // an answered entry is never dropped as stale: it settles first, then frees its place
        _fulfill(2, 123);
        t += 4 hours;
        vm.warp(t);
        _collect(FEE);
        assertEq(drops.pending(a)[1].requestId, 6, "request 2 settled, its entry reused");
    }

    function test_onlyGameActionsQueuesAndOnlyTimelockSwapsRouter() public {
        vm.prank(alice);
        vm.expectRevert();
        drops.onCollect(a, alice, FARMER, 1, 6);
        vm.prank(alice);
        vm.expectRevert();
        drops.setRouter(RandomnessRouter(address(0)));
    }

    function test_routerSwapKeepsQueuedRollsSettleable() public {
        _collect(FEE);
        RandomnessRouter old = router;
        RandomnessRouter next = new RandomnessRouter(IVRFV2PlusWrapper(address(vrf)), address(drops));
        vm.prank(admin);
        drops.setRouter(next);
        _fulfill(1, _wordHitting(0, 5_000)); // the old router gets the answer
        drops.settle(a);
        assertGe(items.inventoryOf(alice, GOLDEN_SEED), 1);
        assertEq(address(drops.pending(a)[0].router), address(0));
        assertTrue(address(old) != address(next));
    }
}
