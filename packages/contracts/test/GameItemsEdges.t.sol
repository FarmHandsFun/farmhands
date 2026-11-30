// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {GameItemsBase} from "./GameItemsBase.sol";
import {GameItems} from "../src/GameItems.sol";
import {Vm} from "forge-std/Vm.sol";

/// @dev A trader that refuses BNB, to prove a failed withdrawal reverts without losing the balance.
contract RejectingTrader {
    GameItems internal gi;

    constructor(GameItems gi_) {
        gi = gi_;
    }

    function bid(uint16 item, uint96 price, uint32 qty) external payable {
        gi.placeLimit{value: msg.value}(item, true, price, qty, false, 0, 0);
    }

    function cancel(uint64 id) external {
        gi.cancel(id);
    }

    function withdraw() external {
        gi.withdraw();
    }

    receive() external payable {
        revert("no thanks");
    }
}

contract GameItemsEdgesTest is GameItemsBase {
    function test_constructorRejectsBadConfig() public {
        vm.expectRevert(GameItems.FeeAboveCap.selector);
        new GameItems(admin, guardian, chars, reg, cfg, feeTo, 251);
        vm.expectRevert(GameItems.ZeroAddress.selector);
        new GameItems(admin, guardian, chars, reg, cfg, address(0), 250);
    }

    /// Every change is one InventoryChanged event, and nothing a wallet reads as a token transfer.
    function test_inventoryEvents() public {
        assertEq(gi.inventoryOf(alice, ORE), 5_000);
        assertEq(gi.inventoryOf(alice, MARKS), 1_000_000);
        vm.recordLogs();
        gi.mint(alice, ORE, 3);
        gi.burn(alice, ORE, 2);
        vm.prank(alice);
        gi.placeLimit(ORE, false, 1e12, 1, false, 0, 0); // escrow move (Pack -> this contract) and the listing fee
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 changed = keccak256("InventoryChanged(address,address,address,uint16,uint256)");
        bytes32 transferSingle = keccak256("TransferSingle(address,address,address,uint256,uint256)");
        uint256 n;
        for (uint256 i; i < logs.length; ++i) {
            assertTrue(logs[i].topics[0] != transferSingle, "no ERC-1155 events");
            if (logs[i].topics[0] == changed) ++n;
        }
        assertEq(n, 4, "mint, burn, escrow, listing fee");
        assertEq(gi.inventoryOf(alice, ORE), 5_000);
    }

    function test_burnBatchAndStorageErrors() public {
        uint16[] memory ids = new uint16[](2);
        uint256[] memory amts = new uint256[](2);
        ids[0] = ORE;
        ids[1] = MARKS;
        amts[0] = 10;
        amts[1] = 500;
        gi.burnBatch(alice, ids, amts);
        assertEq(gi.packOf(alice, ORE), 4_990);
        assertEq(gi.totalSupply(ORE), 15_000 - 10);
        vm.expectRevert(GameItems.BadQty.selector);
        gi.burnBatch(alice, ids, new uint256[](1));
        vm.expectRevert(abi.encodeWithSelector(GameItems.InsufficientBalance.selector, uint256(ORE), 0, 1));
        gi.unstash(alice, ORE, 1);
    }

    function test_gameContractsCannotTouchEscrow() public {
        _ask(alice, ORE, 2 * P, 10);
        vm.expectRevert(GameItems.EscrowAccount.selector);
        gi.mint(address(gi), ORE, 1);
        vm.expectRevert(GameItems.EscrowAccount.selector);
        gi.mint(address(0), ORE, 1);
        vm.expectRevert(GameItems.EscrowAccount.selector);
        gi.burn(address(gi), ORE, 10);
        vm.expectRevert(GameItems.EscrowAccount.selector);
        gi.burnBatch(address(gi), new uint16[](0), new uint256[](0));
        vm.expectRevert(GameItems.EscrowAccount.selector);
        gi.stash(address(gi), ORE, 10);
        vm.expectRevert(GameItems.EscrowAccount.selector);
        gi.unstash(address(gi), ORE, 10);
        assertEq(gi.packOf(address(gi), ORE), 10);
    }

    function test_feeRecipientChange() public {
        address next = makeAddr("next");
        vm.prank(admin);
        gi.setFeeRecipient(next);
        assertEq(gi.feeRecipient(), next);
        vm.prank(next);
        vm.expectRevert(GameItems.NothingToWithdraw.selector);
        gi.withdrawFees();
    }

    function test_valueAndQtyErrors() public {
        vm.startPrank(alice);
        vm.expectRevert(GameItems.BadValue.selector);
        gi.placeLimit{value: 1}(ORE, false, P, 10, false, 0, 0);
        vm.expectRevert(GameItems.BadValue.selector);
        gi.marketBuy{value: 1}(ORE, 10, P);
        vm.expectRevert(GameItems.BadQty.selector);
        gi.marketSell(ORE, 0, P);
        vm.expectRevert(GameItems.UnknownOrder.selector);
        gi.cancel(42);
        vm.expectRevert(GameItems.NothingToWithdraw.selector);
        gi.withdraw();
        vm.stopPrank();
    }

    function test_failedWithdrawRevertsAndKeepsBalance() public {
        RejectingTrader t = new RejectingTrader(gi);
        chars.make(address(t), 10);
        gi.mint(address(t), MARKS, 1_000_000);
        vm.deal(address(this), 1 ether);
        t.bid{value: uint256(P) * 10}(ORE, P, 10);
        t.cancel(1);
        vm.expectRevert(GameItems.TransferFailed.selector);
        t.withdraw();
        assertEq(gi.claimable(address(t)), uint256(P) * 10, "balance kept for a later withdrawal");
        _assertSolvent();
    }

    function test_zeroListingFeeIsAllowed() public {
        cfg.set(5, 0, 1e9);
        uint256 before = gi.packOf(alice, MARKS);
        _ask(alice, ORE, 2 * P, 10);
        assertEq(gi.packOf(alice, MARKS), before);
    }

    function test_hintValidationBranches() public {
        vm.startPrank(alice);
        // empty book: hints must be zero
        vm.expectRevert(GameItems.BadHint.selector);
        gi.placeLimit(ORE, false, 2 * P, 1, false, 0, 5 * P);
        gi.placeLimit(ORE, false, 2 * P, 1, false, 0, 0);
        gi.placeLimit(ORE, false, 6 * P, 1, false, 2 * P, 0);
        // better hint that is not a level
        vm.expectRevert(GameItems.BadHint.selector);
        gi.placeLimit(ORE, false, 4 * P, 1, false, 3 * P, 6 * P);
        // better hint that is worse than the price
        vm.expectRevert(GameItems.BadHint.selector);
        gi.placeLimit(ORE, false, 4 * P, 1, false, 6 * P, 0);
        // worse hint that is not adjacent to better
        vm.expectRevert(GameItems.BadHint.selector);
        gi.placeLimit(ORE, false, 4 * P, 1, false, 2 * P, 0);
        // price beyond the worse hint
        vm.expectRevert(GameItems.BadHint.selector);
        gi.placeLimit(ORE, false, 7 * P, 1, false, 2 * P, 6 * P);
        // claimed new best that isn't better than the current best
        vm.expectRevert(GameItems.BadHint.selector);
        gi.placeLimit(ORE, false, 3 * P, 1, false, 0, 2 * P);
        // correct middle insert, then tail append
        gi.placeLimit(ORE, false, 4 * P, 1, false, 2 * P, 6 * P);
        gi.placeLimit(ORE, false, 8 * P, 1, false, 6 * P, 0);
        vm.stopPrank();

        GameItems.Level memory lv = gi.level(ORE, false, 4 * P);
        assertEq(lv.better, 2 * P);
        assertEq(lv.worse, 6 * P);
        assertEq(lv.total, 1);
        (uint96 b, uint96 w) = gi.findHint(ORE, false, 9 * P);
        assertEq(b, 8 * P);
        assertEq(w, 0);
        (b, w) = gi.findHint(ORE, false, 4 * P);
        assertEq(b, 2 * P, "existing level returns its neighbours");
        assertEq(w, 6 * P);
    }

    function test_bidSideOrderingAndRemovalRelinks() public {
        uint64[3] memory ids;
        uint96[3] memory prices = [uint96(2 * P), uint96(5 * P), uint96(3 * P)];
        for (uint256 i; i < 3; ++i) {
            (ids[i],) = _bid(bob, ORE, prices[i], 5);
        }
        (uint96[] memory ps,) = gi.levels(ORE, true, 10);
        assertEq(ps[0], 5 * P);
        assertEq(ps[1], 3 * P);
        assertEq(ps[2], 2 * P);
        vm.prank(bob);
        gi.cancel(ids[2]); // remove the middle level (3P)
        (ps,) = gi.levels(ORE, true, 10);
        assertEq(ps.length, 2);
        assertEq(gi.level(ORE, true, 5 * P).worse, 2 * P);
        assertEq(gi.level(ORE, true, 2 * P).better, 5 * P);
        vm.prank(bob);
        gi.cancel(ids[1]); // remove the best
        assertEq(gi.bestPrice(ORE, true), 2 * P);
        _assertSolvent();
    }

    function test_fifoRelinkWhenMiddleOrderCancelled() public {
        (uint64 a,) = _ask(alice, ORE, 2 * P, 1);
        (uint64 b,) = _ask(bob, ORE, 2 * P, 1);
        (uint64 c,) = _ask(carol, ORE, 2 * P, 1);
        vm.prank(bob);
        gi.cancel(b);
        assertEq(gi.order(a).next, c);
        assertEq(gi.order(c).prev, a);
        vm.prank(carol);
        gi.cancel(c);
        assertEq(gi.level(ORE, false, 2 * P).tail, a);
    }

    /// @dev 31 one-unit asks: a taker stops at MAX_FILLS with cheaper asks still on the book. Its remainder must go
    ///      back instead of resting above them, for a bid and for an ask alike.
    function _thirtyOneMakers(bool asks) internal returns (address taker) {
        taker = makeAddr("taker");
        chars.make(taker, 10);
        vm.deal(taker, 100 ether);
        gi.mint(taker, MARKS, 1_000_000);
        gi.mint(taker, ORE, 5_000);
        for (uint256 i; i < 20; ++i) asks ? _ask(alice, ORE, 2 * P, 1) : _bid(alice, ORE, 2 * P, 1);
        for (uint256 i; i < 11; ++i) asks ? _ask(bob, ORE, 2 * P, 1) : _bid(bob, ORE, 2 * P, 1);
    }

    function test_bidCappedByMaxFillsNeverRestsAcrossTheBook() public {
        address taker = _thirtyOneMakers(true);
        uint256 marks = gi.packOf(taker, MARKS);
        (uint64 id, uint32 filled) = _bid(taker, ORE, 3 * P, 40);
        assertEq(filled, gi.MAX_FILLS());
        assertEq(id, 0, "nothing rests");
        assertEq(gi.bestPrice(ORE, true), 0, "no bid on the book");
        assertEq(gi.bestPrice(ORE, false), 2 * P, "the 31st ask is still there");
        // paid 30 fills at the ask's price; the 10 left over and the price improvement come back as claimable
        assertEq(gi.claimable(taker), uint256(3 * P) * 40 - uint256(2 * P) * 30);
        assertEq(gi.packOf(taker, MARKS), marks, "no listing fee: nothing rested");
        _assertSolvent();
    }

    function test_askCappedByMaxFillsNeverRestsAcrossTheBook() public {
        address taker = _thirtyOneMakers(false);
        uint256 ore = gi.packOf(taker, ORE);
        (uint64 id, uint32 filled) = _ask(taker, ORE, P, 40);
        assertEq(filled, gi.MAX_FILLS());
        assertEq(id, 0, "nothing rests");
        assertEq(gi.bestPrice(ORE, false), 0, "no ask on the book");
        assertEq(gi.bestPrice(ORE, true), 2 * P, "the 31st bid is still there");
        assertEq(gi.packOf(taker, ORE), ore - 30, "the 10 unsold come back to the Pack");
        _assertSolvent();
    }
}
