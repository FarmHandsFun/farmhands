// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {GameFixture} from "./GameFixture.sol";
import {Board} from "../src/Board.sol";
import {IItemRegistry} from "../src/interfaces/IItemRegistry.sol";

/// @dev The order pool is capped at 64 items so deliver (with the refill it triggers) stays cheap
///      (audit finding 5: 37 items ≈ 519k gas, 64 ≈ 656k, 150 ≈ 1.07M).
contract PoolGasTest is GameFixture {
    function _growPool(uint256 extra) internal {
        uint16 first = reg.itemCount() + 1;
        IItemRegistry.Item[] memory its = new IItemRegistry.Item[](extra);
        IItemRegistry.Details[] memory ds = new IItemRegistry.Details[](extra);
        uint16[] memory ids = new uint16[](extra);
        uint16[] memory w = new uint16[](extra);
        uint8[] memory r = new uint8[](extra);
        for (uint256 i; i < extra; ++i) {
            its[i] = IItemRegistry.Item(4_000, 99, IItemRegistry.ItemClass.T0, 2, true, true);
            ds[i].cycleSec = 3600;
            // forge-lint: disable-next-line(unsafe-typecast) test ids
            (ids[i], w[i]) = (first + uint16(i), 10_000);
        }
        vm.prank(owner);
        reg.addItems(first, its, ds);
        vm.prank(admin);
        board.addPoolItems(ids, w, r);
    }

    function _deliverGas() internal returns (uint256 used) {
        agentId.set(alice, "alice");
        vm.prank(alice);
        game.claim(1);
        uint32 id = chars.charOf(alice);
        vm.warp(1_800_000_000 + 17_280); // a refill is due when the next order goes out
        Board.Order memory o = board.boardOf(id)[0];
        _give(alice, o.item, o.qty);
        vm.prank(alice);
        uint256 g = gasleft();
        board.deliver(0, o.item, o.qty);
        used = g - gasleft();
    }

    function test_deliverStaysCheapAtTheFullPool() public {
        _growPool(64 - 37);
        uint256 gasUsed = _deliverGas();
        emit log_named_uint("deliver gas, pool 64 (cap)", gasUsed);
        assertLt(gasUsed, 700_000, "a refilling deliver at the full pool");
        vm.expectRevert(Board.BadAmount.selector);
        this.growPool(1); // item 65: refused
    }

    function growPool(uint256 extra) external {
        _growPool(extra);
    }
}
