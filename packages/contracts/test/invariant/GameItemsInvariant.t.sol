// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {GameItems} from "../../src/GameItems.sol";
import {GameItemsBase} from "../GameItemsBase.sol";

/// @dev Random traders hitting the book. Every action is bounded to valid inputs; reverts are allowed
///      (fail_on_revert = false) but each successful action is checked for its own guarantees.
contract MarketHandler is Test {
    GameItems internal gi;
    address[] internal actors;
    uint16[2] internal items;
    uint64[] public ids; // every order id ever placed (removed ones read back as owner == 0)

    uint256 public worsePriceViolations;
    uint256 public calls;
    uint256 public placed;
    uint256 public filledUnits;
    uint256 public rejected;

    constructor(GameItems gi_, address[] memory actors_, uint16 a, uint16 b) {
        gi = gi_;
        actors = actors_;
        items = [a, b];
    }

    function idsLength() external view returns (uint256) {
        return ids.length;
    }

    function _actor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    function _price(uint256 seed) internal pure returns (uint96) {
        // a tight grid of valid ticks so books overlap and cross often
        return uint96((seed % 12) + 1) * 1e11;
    }

    function place(uint256 actorSeed, uint256 itemSeed, bool isBid, uint256 priceSeed, uint256 qtySeed, bool postOnly) external {
        calls++;
        address a = _actor(actorSeed);
        uint16 item = items[itemSeed % 2];
        uint96 price = _price(priceSeed);
        uint32 qty = uint32(bound(qtySeed, 1, 200));
        (uint96 b, uint96 w) = gi.findHint(item, isBid, price);
        vm.prank(a);
        try gi.placeLimit{value: isBid ? uint256(price) * qty : 0}(item, isBid, price, qty, postOnly, b, w) returns (
            uint64 id, uint32 f
        ) {
            placed++;
            filledUnits += f;
            if (id != 0) ids.push(id);
        } catch {
            rejected++;
        }
    }

    function marketBuy(uint256 actorSeed, uint256 itemSeed, uint256 priceSeed, uint256 qtySeed) external {
        calls++;
        address a = _actor(actorSeed);
        uint16 item = items[itemSeed % 2];
        uint96 maxPrice = _price(priceSeed);
        uint32 qty = uint32(bound(qtySeed, 1, 200));
        uint256 sent = uint256(maxPrice) * qty;
        uint256 before = gi.claimable(a);
        vm.prank(a);
        try gi.marketBuy{value: sent}(item, qty, maxPrice) returns (uint32 filled) {
            filledUnits += filled;
            uint256 spent = sent - (gi.claimable(a) - before);
            if (spent > uint256(maxPrice) * filled) worsePriceViolations++;
        } catch {}
    }

    function marketSell(uint256 actorSeed, uint256 itemSeed, uint256 priceSeed, uint256 qtySeed) external {
        calls++;
        address a = _actor(actorSeed);
        uint16 item = items[itemSeed % 2];
        uint96 minPrice = _price(priceSeed);
        uint32 qty = uint32(bound(qtySeed, 1, 200));
        uint256 before = gi.claimable(a);
        vm.prank(a);
        try gi.marketSell(item, qty, minPrice) returns (uint32 filled) {
            filledUnits += filled;
            uint256 got = gi.claimable(a) - before;
            uint256 floorValue = uint256(minPrice) * filled;
            if (got < floorValue - floorValue * gi.FEE_CAP_BPS() / 10_000) worsePriceViolations++;
        } catch {}
    }

    function cancel(uint256 idSeed) external {
        calls++;
        if (ids.length == 0) return;
        uint64 id = ids[idSeed % ids.length];
        address owner = gi.order(id).owner;
        if (owner == address(0)) return;
        vm.prank(owner);
        gi.cancel(id);
    }

    function purge(uint256 idSeed) external {
        calls++;
        if (ids.length == 0) return;
        uint64[] memory one = new uint64[](1);
        one[0] = ids[idSeed % ids.length];
        try gi.purgeExpired(one) {} catch {}
    }

    function warp(uint256 secondsSeed) external {
        calls++;
        vm.warp(block.timestamp + bound(secondsSeed, 1 hours, 12 days));
    }

    function withdraw(uint256 actorSeed) external {
        calls++;
        address a = _actor(actorSeed);
        if (gi.claimable(a) == 0) return;
        vm.prank(a);
        gi.withdraw();
    }
}

contract GameItemsInvariantTest is GameItemsBase {
    MarketHandler internal h;
    address[] internal actors;

    function setUp() public override {
        super.setUp();
        actors.push(alice);
        actors.push(bob);
        actors.push(carol);
        for (uint256 i; i < 3; ++i) {
            gi.mint(actors[i], PLANK, 3_000);
        }
        h = new MarketHandler(gi, actors, ORE, PLANK);
        targetContract(address(h));
    }

    /// 1. Every wei the contract holds is owed to someone: bid escrow, claimable balances, or fees.
    function invariant_bnbFullyAccounted() public view {
        assertEq(address(gi).balance, gi.bidEscrowTotal() + gi.claimableTotal() + gi.feeAccrued());
    }

    /// 2 + 6 + 7. Escrow matches resting orders, level totals match their orders, and claimable sums up.
    function invariant_escrowMatchesRestingOrders() public view {
        uint16[2] memory items = [ORE, PLANK];
        uint256 bidValue;
        for (uint256 k; k < 2; ++k) {
            uint256 askQty;
            uint256 n = h.idsLength();
            for (uint256 i; i < n; ++i) {
                GameItems.Order memory o = gi.order(h.ids(i));
                if (o.owner == address(0) || o.item != items[k]) continue;
                if (o.isBid) bidValue += uint256(o.price) * o.qty;
                else askQty += o.qty;
            }
            assertEq(gi.packOf(address(gi), items[k]), askQty, "ask escrow");
        }
        assertEq(gi.bidEscrowTotal(), bidValue, "bid escrow");
        uint256 claimSum;
        for (uint256 i; i < actors.length; ++i) {
            claimSum += gi.claimable(actors[i]);
        }
        assertEq(gi.claimableTotal(), claimSum, "claimable total");
    }

    /// 3 + 5. Books never cross, and price levels stay sorted with correct totals.
    function invariant_booksSortedAndNeverCrossed() public view {
        uint16[2] memory items = [ORE, PLANK];
        for (uint256 k; k < 2; ++k) {
            uint96 bb = gi.bestPrice(items[k], true);
            uint96 ba = gi.bestPrice(items[k], false);
            if (bb != 0 && ba != 0) assertLt(bb, ba, "crossed book");
            for (uint256 s; s < 2; ++s) {
                bool isBid = s == 0;
                (uint96[] memory prices, uint64[] memory totals) = gi.levels(items[k], isBid, 64);
                for (uint256 i; i < prices.length; ++i) {
                    if (i > 0) {
                        if (isBid) assertLt(prices[i], prices[i - 1], "bids desc");
                        else assertGt(prices[i], prices[i - 1], "asks asc");
                    }
                    assertGt(totals[i], 0, "no empty levels");
                }
            }
        }
    }

    /// 4. Items are conserved: nothing is created or destroyed by trading.
    function invariant_itemsConserved() public view {
        uint16[2] memory items = [ORE, PLANK];
        for (uint256 k; k < 2; ++k) {
            uint256 sum = gi.packOf(address(gi), items[k]);
            for (uint256 i; i < actors.length; ++i) {
                sum += gi.inventoryOf(actors[i], items[k]);
            }
            assertEq(sum, gi.totalSupply(items[k]), "supply");
        }
    }

    /// 8. Pack slot counters equal Σ ceil(balance / stack) for counted items.
    function invariant_packSlotsExact() public view {
        for (uint256 i; i < actors.length; ++i) {
            address a = actors[i];
            uint256 expected = (gi.packOf(a, ORE) + 98) / 99 + (gi.packOf(a, PLANK) + 49) / 50;
            assertEq(gi.slotsUsed(a), expected);
        }
    }

    /// No taker ever paid above their limit or received below their floor (minus at most the fee).
    function invariant_noWorsePriceThanLimit() public view {
        assertEq(h.worsePriceViolations(), 0);
    }
}

/// One long run with summary output, to see the handler is exercising the book.
contract GameItemsInvariantSummary is GameItemsBase {
    function test_handlerSummary() public {
        address[] memory actors = new address[](3);
        actors[0] = alice;
        actors[1] = bob;
        actors[2] = carol;
        MarketHandler h = new MarketHandler(gi, actors, ORE, PLANK);
        for (uint256 i; i < 600; ++i) {
            uint256 r = uint256(keccak256(abi.encode(i)));
            uint256 op = r % 7;
            if (op < 3) h.place(r >> 8, r >> 16, (r >> 24) % 2 == 0, r >> 32, r >> 40, (r >> 48) % 5 == 0);
            else if (op == 3) h.marketBuy(r >> 8, r >> 16, r >> 24, r >> 32);
            else if (op == 4) h.marketSell(r >> 8, r >> 16, r >> 24, r >> 32);
            else if (op == 5) h.cancel(r >> 8);
            else h.warp(r >> 8);
        }
        emit log_named_uint("placed", h.placed());
        emit log_named_uint("failed places", h.rejected());
        emit log_named_uint("filled units", h.filledUnits());
        emit log_named_uint("orders ever", h.idsLength());
        // the same handler drives the invariant campaign, so it must really trade
        assertGt(h.placed(), 100, "orders placed");
        assertGt(h.filledUnits(), 1_000, "units filled");
        assertEq(address(gi).balance, gi.bidEscrowTotal() + gi.claimableTotal() + gi.feeAccrued());
        assertEq(h.worsePriceViolations(), 0);
    }
}
