// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {ItemRegistry} from "../src/ItemRegistry.sol";
import {IItemRegistry} from "../src/interfaces/IItemRegistry.sol";

contract ItemRegistryTest is Test {
    ItemRegistry internal reg;
    address internal admin = makeAddr("admin");

    function setUp() public {
        reg = new ItemRegistry(admin, admin);
    }

    function _marks() internal pure returns (IItemRegistry.Item memory) {
        return IItemRegistry.Item(0, 0, IItemRegistry.ItemClass.MARKS, 0, false, false);
    }

    function _ore() internal pure returns (IItemRegistry.Item memory) {
        return IItemRegistry.Item(5000, 99, IItemRegistry.ItemClass.T0, 2, true, true);
    }

    function _one(IItemRegistry.Item memory it) internal pure returns (IItemRegistry.Item[] memory a) {
        a = new IItemRegistry.Item[](1);
        a[0] = it;
    }

    function test_appendOnlyWithExplicitIds() public {
        vm.startPrank(admin);
        reg.addItems(1, _one(_marks()));
        reg.addItems(2, _one(_ore()));
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.IdMismatch.selector, 3, 2));
        reg.addItems(2, _one(_ore())); // replaying a batch can't overwrite id 2
        vm.stopPrank();
        assertEq(reg.itemCount(), 2);
        assertEq(reg.item(2).energyMilli, 5000);
        assertTrue(reg.exists(2));
        assertFalse(reg.exists(3));
        assertFalse(reg.exists(0));
    }

    function test_onlyCatalogAdmin() public {
        vm.expectRevert();
        reg.addItems(1, _one(_marks()));
    }

    function test_marksOnlyAtIdOneAndNeverTradable() public {
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidItem.selector, 1));
        reg.addItems(1, _one(_ore())); // id 1 must be Marks
        IItemRegistry.Item memory m = _marks();
        m.tradable = true;
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidItem.selector, 1));
        reg.addItems(1, _one(m));
        m = _marks();
        m.stack = 5;
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidItem.selector, 1));
        reg.addItems(1, _one(m));
        reg.addItems(1, _one(_marks()));
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidItem.selector, 2));
        reg.addItems(2, _one(_marks())); // Marks can't appear twice
        vm.stopPrank();
    }

    function test_rejectsEmptyOrZeroEnergyItems() public {
        vm.startPrank(admin);
        reg.addItems(1, _one(_marks()));
        IItemRegistry.Item memory it = _ore();
        it.energyMilli = 0;
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidItem.selector, 2));
        reg.addItems(2, _one(it));
        it = _ore();
        it.class = IItemRegistry.ItemClass.NONE;
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidItem.selector, 2));
        reg.addItems(2, _one(it));
        vm.stopPrank();
    }

    function test_rejectsBadProfessionAndTradableTickets() public {
        vm.startPrank(admin);
        reg.addItems(1, _one(_marks()));
        IItemRegistry.Item memory it = _ore();
        it.profession = 4;
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidItem.selector, 2));
        reg.addItems(2, _one(it));
        IItemRegistry.Item memory t = IItemRegistry.Item(1000, 0, IItemRegistry.ItemClass.TICKET, 0, true, false);
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidItem.selector, 2));
        reg.addItems(2, _one(t));
        t.tradable = false;
        t.stack = 10;
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidItem.selector, 2));
        reg.addItems(2, _one(t));
        t.stack = 0;
        reg.addItems(2, _one(t));
        vm.stopPrank();
    }

    function test_unknownItemReverts() public {
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.UnknownItem.selector, 7));
        reg.item(7);
    }
}
