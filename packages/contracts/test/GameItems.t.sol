// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {GameItemsBase} from "./GameItemsBase.sol";
import {GameItems} from "../src/GameItems.sol";

contract GameItemsTokenTest is GameItemsBase {
    /// Items are game records, not wallet tokens: no transfer, approval or ERC-1155 entry point exists at all.
    function test_noTransfersOrApprovals() public {
        bytes[4] memory calls = [
            abi.encodeWithSignature("safeTransferFrom(address,address,uint256,uint256,bytes)", alice, bob, ORE, 1, ""),
            abi.encodeWithSignature(
                "safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)", alice, bob, new uint256[](1), new uint256[](1), ""
            ),
            abi.encodeWithSignature("setApprovalForAll(address,bool)", bob, true),
            abi.encodeWithSignature("balanceOf(address,uint256)", alice, ORE)
        ];
        for (uint256 i; i < calls.length; ++i) {
            vm.prank(alice);
            (bool ok,) = address(gi).call(calls[i]);
            assertFalse(ok, "no ERC-1155 entry point");
        }
        assertFalse(gi.supportsInterface(0xd9b67a26), "not ERC-1155");
        assertFalse(gi.supportsInterface(0x0e89341c), "no ERC-1155 metadata");
    }

    function test_onlyMinterCanMintAndBurn() public {
        vm.prank(alice);
        vm.expectRevert();
        gi.mint(alice, ORE, 1);
        vm.prank(alice);
        vm.expectRevert();
        gi.burn(alice, ORE, 1);
    }

    function test_packSlotsTrackCeilOfBalanceOverStack() public {
        address d = makeAddr("dave");
        assertEq(gi.slotsUsed(d), 0);
        gi.mint(d, ORE, 1);
        assertEq(gi.slotsUsed(d), 1);
        gi.mint(d, ORE, 98);
        assertEq(gi.slotsUsed(d), 1);
        gi.mint(d, ORE, 1);
        assertEq(gi.slotsUsed(d), 2);
        gi.mint(d, PLANK, 51);
        assertEq(gi.slotsUsed(d), 4);
        gi.mint(d, MARKS, 1_000_000); // Marks never use a slot
        assertEq(gi.slotsUsed(d), 4);
        gi.burn(d, ORE, 100);
        assertEq(gi.slotsUsed(d), 2);
    }

    function test_stashMovesOutOfPackSlots() public {
        address d = makeAddr("dave");
        gi.mint(d, ORE, 150);
        gi.stash(d, ORE, 100);
        assertEq(gi.packOf(d, ORE), 50);
        assertEq(gi.storedOf(d, ORE), 100);
        assertEq(gi.inventoryOf(d, ORE), 150);
        assertEq(gi.slotsUsed(d), 1);
        gi.unstash(d, ORE, 100);
        assertEq(gi.slotsUsed(d), 2);
    }

    function test_burnNeedsPackBalance() public {
        address d = makeAddr("dave");
        gi.mint(d, ORE, 10);
        gi.stash(d, ORE, 10);
        vm.expectRevert(abi.encodeWithSelector(GameItems.InsufficientBalance.selector, uint256(ORE), 0, 1));
        gi.burn(d, ORE, 1);
    }

    function test_unknownItemReverts() public {
        vm.expectRevert();
        gi.mint(alice, 99, 1);
    }
}

contract GameItemsMarketTest is GameItemsBase {
    function test_limitAskRestsAndBidFillsAtMakerPrice() public {
        (uint64 askId,) = _ask(alice, ORE, 2 * P, 100);
        assertGt(askId, 0);
        assertEq(gi.packOf(address(gi), ORE), 100, "escrowed");
        assertEq(gi.bestPrice(ORE, false), 2 * P);

        // bob bids higher: pays the maker price, the difference is credited back
        (uint64 bidId, uint32 filled) = _bid(bob, ORE, 3 * P, 40);
        assertEq(bidId, 0, "fully filled, nothing rests");
        assertEq(filled, 40);
        assertEq(gi.packOf(bob, ORE), 5_040);
        uint256 value = uint256(2 * P) * 40;
        uint256 fee = value * 250 / 10_000;
        assertEq(gi.claimable(alice), value - fee);
        assertEq(gi.claimable(bob), uint256(P) * 40, "price improvement");
        assertEq(gi.feeAccrued(), fee);
        assertEq(gi.order(askId).qty, 60);
        _assertSolvent();
    }

    function test_fillCountersPerSide() public {
        _ask(alice, ORE, 2 * P, 10);
        _ask(carol, ORE, 2 * P, 10);
        _bid(bob, ORE, 2 * P, 15); // two fills: alice full, carol partial
        assertEq(gi.buyFills(bob), 2);
        assertEq(gi.sellFills(alice), 1);
        assertEq(gi.sellFills(carol), 1);
        assertEq(gi.buyFills(alice), 0);
        vm.prank(alice);
        gi.marketSell(ORE, 1, P); // nothing to hit: no fill, no count
        assertEq(gi.sellFills(alice), 1);
    }

    function test_priceThenTimePriority() public {
        (uint64 a1,) = _ask(alice, ORE, 3 * P, 10);
        (uint64 b1,) = _ask(bob, ORE, 2 * P, 10);
        (uint64 c1,) = _ask(carol, ORE, 2 * P, 10);
        _bid(makeTrader("dave"), ORE, 3 * P, 15);
        assertEq(gi.order(b1).owner, address(0), "best price, first in time: filled first");
        assertEq(gi.order(c1).qty, 5, "same price, later: partially filled");
        assertEq(gi.order(a1).qty, 10, "worse price untouched");
        _assertSolvent();
    }

    function test_marketBuyIsIocAndCreditsUnspent() public {
        _ask(alice, ORE, 2 * P, 10);
        address d = makeTrader("dave");
        vm.prank(d);
        uint32 filled = gi.marketBuy{value: uint256(3 * P) * 25}(ORE, 25, 3 * P);
        assertEq(filled, 10);
        assertEq(gi.bestPrice(ORE, false), 0);
        assertEq(gi.bestPrice(ORE, true), 0, "IOC never rests");
        assertEq(gi.claimable(d), uint256(3 * P) * 25 - uint256(2 * P) * 10);
        _assertSolvent();
    }

    function test_marketSellReturnsUnfilledItems() public {
        _bid(bob, ORE, 2 * P, 10);
        uint256 before = gi.packOf(alice, ORE);
        vm.prank(alice);
        uint32 filled = gi.marketSell(ORE, 25, P);
        assertEq(filled, 10);
        assertEq(gi.packOf(alice, ORE), before - 10);
        assertEq(gi.bidEscrowTotal(), 0);
        _assertSolvent();
    }

    function test_marketOrdersRespectLimit() public {
        _ask(alice, ORE, 5 * P, 10);
        address d = makeTrader("dave");
        vm.prank(d);
        uint32 filled = gi.marketBuy{value: uint256(4 * P) * 10}(ORE, 10, 4 * P);
        assertEq(filled, 0, "never fills above the buyer's limit");
        assertEq(gi.claimable(d), uint256(4 * P) * 10);
    }

    function test_postOnlyRejectsCrossing() public {
        _ask(alice, ORE, 2 * P, 10);
        (uint96 b, uint96 w) = gi.findHint(ORE, true, 2 * P);
        vm.prank(bob);
        vm.expectRevert(GameItems.WouldCross.selector);
        gi.placeLimit{value: uint256(2 * P) * 10}(ORE, true, 2 * P, 10, true, b, w);
    }

    function test_selfTradeCancelsOwnRestingOrder() public {
        (uint64 askId,) = _ask(alice, ORE, 2 * P, 10);
        (uint64 bidId, uint32 filled) = _bid(alice, ORE, 2 * P, 10);
        assertEq(filled, 0);
        assertEq(gi.order(askId).owner, address(0), "own ask removed");
        assertEq(gi.packOf(alice, ORE), 5_000, "ask escrow returned");
        assertGt(bidId, 0, "new bid rests");
        _assertSolvent();
    }

    function test_cancelRefundsExactly() public {
        (uint64 bidId,) = _bid(bob, ORE, 2 * P, 10);
        (uint64 askId,) = _ask(alice, ORE, 3 * P, 7);
        vm.prank(bob);
        gi.cancel(bidId);
        vm.prank(alice);
        gi.cancel(askId);
        assertEq(gi.claimable(bob), uint256(2 * P) * 10);
        assertEq(gi.packOf(alice, ORE), 5_000);
        assertEq(gi.bidEscrowTotal(), 0);
        assertEq(gi.packOf(address(gi), ORE), 0);
        assertEq(gi.openOrders(bob, ORE), 0);
        _assertSolvent();
    }

    function test_onlyOwnerCancels() public {
        (uint64 id,) = _ask(alice, ORE, 2 * P, 10);
        vm.prank(bob);
        vm.expectRevert(GameItems.NotOrderOwner.selector);
        gi.cancel(id);
    }

    function test_pauseBlocksNewOrdersButNotCancelOrWithdraw() public {
        (uint64 id,) = _bid(bob, ORE, 2 * P, 10);
        vm.prank(guardian);
        gi.pauseNewOrders(true);
        vm.prank(alice);
        vm.expectRevert(GameItems.Paused.selector);
        gi.marketSell(ORE, 1, P);
        vm.startPrank(bob);
        gi.cancel(id);
        uint256 before = bob.balance;
        gi.withdraw();
        vm.stopPrank();
        assertEq(bob.balance - before, uint256(2 * P) * 10);
        _assertSolvent();
    }

    function test_expiredOrdersArePurgedAndSkipped() public {
        (uint64 oldAsk,) = _ask(alice, ORE, 2 * P, 10);
        vm.warp(block.timestamp + 31 days);
        (uint64 freshAsk,) = _ask(bob, ORE, 3 * P, 10);
        address d = makeTrader("dave");
        vm.prank(d);
        uint32 filled = gi.marketBuy{value: uint256(3 * P) * 5}(ORE, 5, 3 * P);
        assertEq(filled, 5, "expired best ask skipped, fresh one filled");
        assertEq(gi.order(oldAsk).owner, address(0));
        assertEq(gi.packOf(alice, ORE), 5_000, "expired escrow returned");
        assertEq(gi.order(freshAsk).qty, 5);
        _assertSolvent();
    }

    function test_purgeOnlyExpired() public {
        (uint64 id,) = _ask(alice, ORE, 2 * P, 10);
        uint64[] memory ids = new uint64[](1);
        ids[0] = id;
        gi.purgeExpired(ids); // not expired yet: skipped
        assertEq(gi.order(id).qty, 10);
        vm.warp(block.timestamp + 30 days);
        gi.purgeExpired(ids);
        assertEq(gi.packOf(alice, ORE), 5_000);
        gi.purgeExpired(ids); // already gone: a racing keeper's batch still succeeds
    }

    function test_badHintReverts() public {
        _ask(alice, ORE, 2 * P, 10);
        _ask(alice, ORE, 4 * P, 10);
        vm.prank(bob);
        vm.expectRevert(GameItems.BadHint.selector);
        gi.placeLimit(ORE, false, 3 * P, 10, false, 0, 4 * P); // 3 is not the new best
        (uint96 b, uint96 w) = gi.findHint(ORE, false, 3 * P);
        assertEq(b, 2 * P);
        assertEq(w, 4 * P);
        vm.prank(bob);
        gi.placeLimit(ORE, false, 3 * P, 10, false, b, w);
        (uint96[] memory prices, uint64[] memory totals) = gi.levels(ORE, false, 5);
        assertEq(prices.length, 3);
        assertEq(prices[0], 2 * P);
        assertEq(prices[1], 3 * P);
        assertEq(prices[2], 4 * P);
        assertEq(totals[1], 10);
    }

    function test_ticksLimitToThreeSignificantDigits() public view {
        assertTrue(gi.isValidTick(123));
        assertTrue(gi.isValidTick(1230000));
        assertFalse(gi.isValidTick(1234));
        assertFalse(gi.isValidTick(0));
    }

    function test_orderChecks() public {
        vm.startPrank(alice);
        vm.expectRevert(GameItems.BadPrice.selector);
        gi.placeLimit(ORE, false, 1_234_000_000_001, 10, false, 0, 0);
        vm.expectRevert(GameItems.OrderTooSmall.selector);
        gi.placeLimit(ORE, false, 1, 10, false, 0, 0);
        vm.expectRevert(abi.encodeWithSelector(GameItems.NotTradable.selector, BADGE_LIKE));
        gi.placeLimit(BADGE_LIKE, false, P, 1, false, 0, 0);
        vm.expectRevert(abi.encodeWithSelector(GameItems.NotTradable.selector, MARKS));
        gi.placeLimit(MARKS, false, P, 1, false, 0, 0);
        vm.expectRevert(GameItems.BadValue.selector);
        gi.placeLimit{value: 1}(ORE, true, P, 10, false, 0, 0);
        vm.stopPrank();
    }

    function test_onlyCharactersAtMarketRankTrade() public {
        address stranger = makeAddr("stranger");
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        vm.expectRevert(GameItems.NotTrader.selector);
        gi.marketBuy{value: P}(ORE, 1, P);
        chars.make(stranger, 4);
        vm.prank(stranger);
        vm.expectRevert(GameItems.NotTrader.selector);
        gi.marketBuy{value: P}(ORE, 1, P);
    }

    function test_listingFeeBurnsMarksOnlyWhenResting() public {
        uint256 before = gi.packOf(alice, MARKS);
        _ask(alice, ORE, 2 * P, 10);
        assertEq(before - gi.packOf(alice, MARKS), 8_000);
        vm.prank(bob);
        gi.marketBuy{value: uint256(2 * P) * 10}(ORE, 10, 2 * P);
        assertEq(gi.packOf(bob, MARKS), 1_000_000, "takers that don't rest pay no listing fee");
    }

    function test_restingWithoutMarksReverts() public {
        address d = makeTrader("dave");
        gi.burn(d, MARKS, gi.packOf(d, MARKS));
        gi.mint(d, ORE, 10);
        vm.prank(d);
        vm.expectRevert();
        gi.placeLimit(ORE, false, 2 * P, 10, false, 0, 0);
    }

    function test_maxOpenOrdersPerItem() public {
        for (uint256 i; i < 20; ++i) {
            _ask(alice, ORE, uint96(P * (i + 2)), 1);
        }
        (uint96 b, uint96 w) = gi.findHint(ORE, false, 50 * P);
        vm.prank(alice);
        vm.expectRevert(GameItems.TooManyOpenOrders.selector);
        gi.placeLimit(ORE, false, 50 * P, 1, false, b, w);
    }

    function test_fillsPerTakerAreBounded() public {
        address[] memory makers = new address[](40);
        for (uint256 i; i < 40; ++i) {
            makers[i] = makeTrader(string(abi.encodePacked("m", vm.toString(i))));
            _ask(makers[i], ORE, 2 * P, 1);
        }
        address d = makeTrader("dave");
        vm.prank(d);
        uint32 filled = gi.marketBuy{value: uint256(2 * P) * 40}(ORE, 40, 2 * P);
        assertEq(filled, 30, "MAX_FILLS");
        _assertSolvent();
    }

    function test_feeCap() public {
        vm.startPrank(admin);
        vm.expectRevert(GameItems.FeeAboveCap.selector);
        gi.setFee(251);
        gi.setFee(100);
        vm.expectRevert(GameItems.ZeroAddress.selector);
        gi.setFeeRecipient(address(0));
        vm.stopPrank();
        assertEq(gi.feeBps(), 100);
    }

    function test_largeOrdersAreAllowed() public {
        gi.mint(alice, ORE, 100_000);
        _ask(alice, ORE, 1e15, 50_000); // 50 BNB notional
        (, uint32 filled) = _bid(bob, ORE, 1e15, 50_000);
        assertEq(filled, 50_000);
        _assertSolvent();
    }

    function test_feeRecipientWithdrawsOnlyFees() public {
        _ask(alice, ORE, 2 * P, 10);
        _bid(bob, ORE, 2 * P, 10);
        uint256 fee = gi.feeAccrued();
        assertGt(fee, 0);
        vm.prank(alice);
        vm.expectRevert(GameItems.NotOrderOwner.selector);
        gi.withdrawFees();
        vm.prank(feeTo);
        gi.withdrawFees();
        assertEq(feeTo.balance, fee);
        _assertSolvent();
    }

    function testFuzz_crossingTradeConservesValue(uint96 askTicks, uint96 bidTicks, uint32 askQty, uint32 bidQty) public {
        askTicks = uint96(bound(askTicks, 1, 999));
        bidTicks = uint96(bound(bidTicks, 1, 999));
        askQty = uint32(bound(askQty, 1, 5_000));
        bidQty = uint32(bound(bidQty, 1, 5_000));
        uint96 ask = askTicks * 1e9;
        uint96 bid = bidTicks * 1e9;
        vm.assume(uint256(ask) * askQty >= 1e9 && uint256(bid) * bidQty >= 1e9);

        uint256 itemsBefore = gi.packOf(alice, ORE) + gi.packOf(bob, ORE);
        _ask(alice, ORE, ask, askQty);
        (, uint32 filled) = _bid(bob, ORE, bid, bidQty);
        uint32 expected = bid >= ask ? (askQty < bidQty ? askQty : bidQty) : 0;
        assertEq(filled, expected);
        assertEq(gi.packOf(alice, ORE) + gi.packOf(bob, ORE) + gi.packOf(address(gi), ORE), itemsBefore, "items conserved");
        if (filled > 0) {
            uint256 value = uint256(ask) * filled;
            assertEq(gi.claimable(alice), value - value * 250 / 10_000, "seller gets maker price minus fee");
        }
        _assertSolvent();
    }

    function makeTrader(string memory name) internal returns (address a) {
        a = makeAddr(name);
        chars.make(a, 10);
        vm.deal(a, 100 ether);
        gi.mint(a, MARKS, 1_000_000);
        gi.mint(a, ORE, 5_000);
    }
}
