// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {GameItems} from "../src/GameItems.sol";
import {ItemRegistry} from "../src/ItemRegistry.sol";
import {IItemRegistry} from "../src/interfaces/IItemRegistry.sol";
import {MockCharacters, MockMarketConfig, detailsFor} from "./mocks/Mocks.sol";

abstract contract GameItemsBase is Test {
    GameItems internal gi;
    ItemRegistry internal reg;
    MockCharacters internal chars;
    MockMarketConfig internal cfg;

    address internal admin = makeAddr("admin");
    address internal guardian = makeAddr("guardian");
    address internal feeTo = makeAddr("feeTo");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");

    uint16 internal constant MARKS = 1;
    uint16 internal constant ORE = 2; // T0, stack 99, tradable
    uint16 internal constant PLANK = 3; // T1, stack 50, tradable
    uint16 internal constant BADGE_LIKE = 4; // not tradable
    uint96 internal constant P = 1e12; // a valid tick (1 significant digit)

    function setUp() public virtual {
        reg = new ItemRegistry(admin, admin);
        IItemRegistry.Item[] memory items = new IItemRegistry.Item[](4);
        items[0] = IItemRegistry.Item(0, 0, IItemRegistry.ItemClass.MARKS, 0, false, false);
        items[1] = IItemRegistry.Item(5000, 99, IItemRegistry.ItemClass.T0, 2, true, true);
        items[2] = IItemRegistry.Item(7000, 50, IItemRegistry.ItemClass.T1, 3, true, true);
        items[3] = IItemRegistry.Item(60000, 10, IItemRegistry.ItemClass.DECOR, 0, false, false);
        vm.prank(admin);
        reg.addItems(1, items, detailsFor(items));

        chars = new MockCharacters();
        cfg = new MockMarketConfig();
        gi = new GameItems(admin, guardian, chars, reg, cfg, feeTo, 250, "https://api.farmhands.fun/meta/{id}.json");
        bytes32 minter = gi.MINTER_ROLE();
        vm.prank(admin);
        gi.grantRole(minter, address(this));

        for (uint256 i; i < 3; ++i) {
            address a = [alice, bob, carol][i];
            chars.make(a, 10);
            vm.deal(a, 100 ether);
            gi.mint(a, MARKS, 1_000_000); // 1,000 Marks for listing fees
            gi.mint(a, ORE, 5_000);
        }
    }

    function _ask(address who, uint16 item, uint96 price, uint32 qty) internal returns (uint64 id, uint32 filled) {
        (uint96 b, uint96 w) = gi.findHint(item, false, price);
        vm.prank(who);
        return gi.placeLimit(item, false, price, qty, false, b, w);
    }

    function _bid(address who, uint16 item, uint96 price, uint32 qty) internal returns (uint64 id, uint32 filled) {
        (uint96 b, uint96 w) = gi.findHint(item, true, price);
        vm.prank(who);
        return gi.placeLimit{value: uint256(price) * qty}(item, true, price, qty, false, b, w);
    }

    /// @dev The two accounting invariants every test must leave intact.
    function _assertSolvent() internal view {
        assertEq(address(gi).balance, gi.bidEscrowTotal() + gi.claimableTotal() + gi.feeAccrued(), "BNB accounting");
    }
}
