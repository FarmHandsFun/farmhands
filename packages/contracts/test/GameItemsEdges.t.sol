// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {GameItemsBase} from "./GameItemsBase.sol";
import {GameItems} from "../src/GameItems.sol";
import {IERC1155} from "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import {IERC1155MetadataURI} from "@openzeppelin/contracts/token/ERC1155/extensions/IERC1155MetadataURI.sol";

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
        new GameItems(admin, guardian, chars, reg, cfg, feeTo, 251, "");
        vm.expectRevert(GameItems.ZeroAddress.selector);
        new GameItems(admin, guardian, chars, reg, cfg, address(0), 250, "");
    }

    function test_erc1155Views() public {
        address[] memory accts = new address[](2);
        uint256[] memory ids = new uint256[](2);
        accts[0] = alice;
        accts[1] = bob;
        ids[0] = ORE;
        ids[1] = MARKS;
        uint256[] memory bals = gi.balanceOfBatch(accts, ids);
        assertEq(bals[0], 5_000);
        assertEq(bals[1], 1_000_000);
        vm.expectRevert(GameItems.BadQty.selector);
        gi.balanceOfBatch(accts, new uint256[](1));

        assertTrue(gi.supportsInterface(type(IERC1155).interfaceId));
        assertTrue(gi.supportsInterface(type(IERC1155MetadataURI).interfaceId));
        assertFalse(gi.supportsInterface(0xdeadbeef));
        assertEq(gi.uri(ORE), "https://api.farmhands.fun/meta/{id}.json");
        vm.prank(admin);
        gi.setURI("ipfs://x/{id}.json");
        assertEq(gi.uri(ORE), "ipfs://x/{id}.json");
        vm.prank(alice);
        vm.expectRevert();
        gi.setURI("evil");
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
        uint64[] memory ids = new uint64[](1);
        ids[0] = 42;
        vm.expectRevert(GameItems.UnknownOrder.selector);
        gi.purgeExpired(ids);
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
}
