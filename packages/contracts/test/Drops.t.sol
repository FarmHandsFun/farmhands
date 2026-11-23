// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {GameFixture} from "./GameFixture.sol";
import {GameActions} from "../src/GameActions.sol";
import {Drops} from "../src/Drops.sol";
import {RandomnessRouter, IVRFV2PlusWrapper} from "../src/RandomnessRouter.sol";
import {IItemRegistry} from "../src/interfaces/IItemRegistry.sol";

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
        assertEq(items.balanceOf(alice, WHEAT), 12);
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
        assertGe(items.balanceOf(alice, GOLDEN_SEED), 1);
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

    /// @dev Worst settle the table cap allows: 16 Farmer drops, 4 queued batches. Drops from every later region share
    ///      this cap, so settle (which runs inside the next work call) stays bounded however the valley grows.
    function test_settleStaysBoundedAtTheFullDropTable() public {
        uint16 first = reg.itemCount() + 1;
        uint256 extra = reg.MAX_DROPS() - reg.drops(FARMER).length;
        IItemRegistry.Item[] memory its = new IItemRegistry.Item[](extra);
        IItemRegistry.Details[] memory ds = new IItemRegistry.Details[](extra);
        for (uint256 i; i < extra; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast) 5E at a 0.1% chance
            its[i] = IItemRegistry.Item(uint32(reg.RARE_ACTION_MILLI_E() * 1e6 / 1_000), 99, IItemRegistry.ItemClass.T1, 1, true, false);
        }
        vm.startPrank(owner);
        reg.addItems(first, its, ds);
        // forge-lint: disable-next-line(unsafe-typecast) test ids
        for (uint256 i; i < extra; ++i) reg.addDrop(FARMER, first + uint16(i), 1_000);
        vm.expectRevert();
        reg.addDrop(FARMER, first, 1_000); // entry 17: refused
        vm.stopPrank();

        for (uint256 i; i < 4; ++i) {
            _collect(FEE);
            _fulfill(i + 1, uint256(keccak256(abi.encode(i))));
            t += 4 hours;
            vm.warp(t);
        }
        uint256 g = gasleft();
        drops.settle(a);
        uint256 used = g - gasleft();
        emit log_named_uint("settle gas: 4 batches x 6 collects x 16 drops", used);
        // 24 work slots (the cap) is 4x the rolls of this test: ~4x the loop, still far below a block
        assertLt(used, 600_000);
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
        assertGe(items.balanceOf(alice, GOLDEN_SEED), 1);
        assertEq(address(drops.pending(a)[0].router), address(0));
        assertTrue(address(old) != address(next));
    }
}
