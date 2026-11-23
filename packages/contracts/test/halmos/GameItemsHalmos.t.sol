// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {GameItems} from "../../src/GameItems.sol";
import {ItemRegistry} from "../../src/ItemRegistry.sol";
import {IItemRegistry} from "../../src/interfaces/IItemRegistry.sol";
import {MockCharacters, MockMarketConfig, detailsFor} from "../mocks/Mocks.sol";

/// @dev Symbolic proofs (halmos) of the order book's money invariants: every check_ holds for every valid price,
///      quantity (1-1,000) and side against a book holding one maker order, not a fuzzed sample.
///      Run: FOUNDRY_DYNAMIC_TEST_LINKING=false halmos --match-contract GameItemsHalmos
///      (halmos does not support the vm.deployCode that Foundry's dynamic test linking puts in place of `new`).
contract GameItemsHalmos is Test {
    GameItems internal gi;
    address internal constant admin = address(0xA11);
    address internal constant alice = address(0xA1);
    address internal constant bob = address(0xB0);
    uint16 internal constant MARKS = 1;
    uint16 internal constant ORE = 2;
    uint96 internal constant P = 1e12;

    /// @dev The same market as GameItemsBase, without forge-std helpers halmos doesn't run.
    function setUp() public {
        ItemRegistry reg = new ItemRegistry(admin, admin);
        IItemRegistry.Item[] memory items = new IItemRegistry.Item[](2);
        items[0] = IItemRegistry.Item(0, 0, IItemRegistry.ItemClass.MARKS, 0, false, false);
        items[1] = IItemRegistry.Item(5000, 99, IItemRegistry.ItemClass.T0, 2, true, true);
        vm.prank(admin);
        reg.addItems(1, items, detailsFor(items));
        MockCharacters chars = new MockCharacters();
        gi = new GameItems(admin, admin, chars, reg, new MockMarketConfig(), address(0xFEE), 250, "");
        bytes32 minter = gi.MINTER_ROLE();
        vm.prank(admin);
        gi.grantRole(minter, address(this));
        for (uint256 i; i < 2; ++i) {
            address a = i == 0 ? alice : bob;
            chars.make(a, 10);
            vm.deal(a, 1e30);
            gi.mint(a, MARKS, 1_000_000);
            gi.mint(a, ORE, 5_000);
        }
    }

    function _solvent() internal view returns (bool) {
        return address(gi).balance == gi.bidEscrowTotal() + gi.claimableTotal() + gi.feeAccrued();
    }

    function _bounds(uint96 price, uint32 qty) internal view {
        vm.assume(qty > 0 && qty <= 1_000);
        vm.assume(price >= P && price <= 1e18 && gi.isValidTick(price));
    }

    /// Bid rests, a market sell hits it: no BNB or item is created or lost, the fee is the 2.5% cap at most.
    function check_bidMeetsSellConserves(uint96 price, uint32 qty, uint32 sellQty) public {
        _bounds(price, qty);
        vm.assume(sellQty > 0 && sellQty <= 1_000);
        uint256 items0 = gi.packOf(alice, ORE) + gi.packOf(bob, ORE) + gi.packOf(address(gi), ORE);
        vm.prank(bob);
        gi.placeLimit{value: uint256(price) * qty}(ORE, true, price, qty, false, 0, 0);
        vm.prank(alice);
        uint32 filled = gi.marketSell(ORE, sellQty, price);

        uint256 value = uint256(price) * filled;
        assert(filled == (sellQty < qty ? sellQty : qty));
        assert(gi.packOf(alice, ORE) + gi.packOf(bob, ORE) + gi.packOf(address(gi), ORE) == items0);
        assert(gi.claimable(alice) + gi.feeAccrued() == value);
        assert(gi.feeAccrued() * 10_000 <= value * 250);
        assert(_solvent());
    }

    /// Ask rests, a market buy takes it: the buyer pays exactly price × filled; the rest of what was sent is claimable.
    function check_askMeetsBuyChargesExactly(uint96 price, uint32 qty, uint32 buyQty, uint96 maxPrice) public {
        _bounds(price, qty);
        vm.assume(buyQty > 0 && buyQty <= 1_000);
        vm.assume(maxPrice >= price && maxPrice <= 1e18 && gi.isValidTick(maxPrice));
        vm.prank(alice);
        gi.placeLimit(ORE, false, price, qty, false, 0, 0);
        uint256 sent = uint256(maxPrice) * buyQty;
        vm.prank(bob);
        uint32 filled = gi.marketBuy{value: sent}(ORE, buyQty, maxPrice);

        assert(filled == (buyQty < qty ? buyQty : qty));
        assert(gi.claimable(bob) == sent - uint256(price) * filled);
        assert(_solvent());
    }

    /// Cancelling returns the escrow in full, on either side.
    function check_cancelReturnsEscrow(bool isBid, uint96 price, uint32 qty) public {
        _bounds(price, qty);
        uint256 ore0 = gi.packOf(alice, ORE);
        vm.prank(alice);
        (uint64 id,) = isBid
            ? gi.placeLimit{value: uint256(price) * qty}(ORE, true, price, qty, false, 0, 0)
            : gi.placeLimit(ORE, false, price, qty, false, 0, 0);
        vm.prank(alice);
        gi.cancel(id);

        assert(gi.packOf(alice, ORE) == ore0);
        assert(gi.claimable(alice) == (isBid ? uint256(price) * qty : 0));
        assert(gi.bidEscrowTotal() == 0 && gi.packOf(address(gi), ORE) == 0);
        assert(_solvent());
    }

    /// A withdrawal takes exactly the caller's claim out of the contract, and nothing from anyone else.
    function check_withdrawTakesOnlyOwnClaim(uint96 price, uint32 qty) public {
        _bounds(price, qty);
        vm.prank(bob);
        gi.placeLimit{value: uint256(price) * qty}(ORE, true, price, qty, false, 0, 0);
        vm.prank(alice);
        gi.marketSell(ORE, qty, price);
        uint256 claim = gi.claimable(alice);
        uint256 before = address(gi).balance;
        uint256 escrow = gi.bidEscrowTotal();
        vm.prank(alice);
        gi.withdraw();

        assert(address(gi).balance == before - claim);
        assert(gi.claimable(alice) == 0 && gi.bidEscrowTotal() == escrow);
        assert(_solvent());
    }
}
