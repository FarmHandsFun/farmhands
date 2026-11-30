// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {GameFixture} from "./GameFixture.sol";
import {Board} from "../src/Board.sol";

/// @dev What the deployment hands over: admin powers to the 48h timelock, nothing left with the deployer.
contract DeployTest is GameFixture {
    function _all() internal view returns (IAccessControl[14] memory) {
        return [
            IAccessControl(address(reg)), IAccessControl(address(book)), IAccessControl(address(chars)),
            IAccessControl(address(cfg)), IAccessControl(address(items)), IAccessControl(address(drops)),
            IAccessControl(address(game)), IAccessControl(address(workshop)), IAccessControl(address(board)),
            IAccessControl(address(shop)), IAccessControl(address(home)), IAccessControl(address(projects)),
            IAccessControl(address(questBook)), IAccessControl(address(quests))
        ];
    }

    function test_ownerKeepsNoAdminPower() public view {
        IAccessControl[14] memory all = _all();
        for (uint256 i; i < all.length; ++i) {
            assertTrue(all[i].hasRole(bytes32(0), admin), "timelock is admin");
            assertFalse(all[i].hasRole(bytes32(0), owner), "deployer renounced admin");
        }
        assertFalse(cfg.hasRole(cfg.BOUNDS_ADMIN_ROLE(), owner));
        assertTrue(cfg.hasRole(cfg.BOUNDS_ADMIN_ROLE(), admin));
        assertFalse(items.hasRole(items.FEE_ADMIN_ROLE(), owner));
        assertTrue(items.hasRole(items.FEE_ADMIN_ROLE(), admin));
        // what the owner EOA keeps: emergency switches and the append-only catalog
        assertTrue(game.hasRole(game.GUARDIAN_ROLE(), owner));
        assertTrue(items.hasRole(items.GUARDIAN_ROLE(), owner));
        assertTrue(cfg.hasRole(cfg.GUARDIAN_ROLE(), owner));
        // the owner can never mint, directly or through content that pays rewards
        assertFalse(items.hasRole(items.MINTER_ROLE(), owner), "no mint button for the owner");
        assertFalse(chars.hasRole(chars.WRITER_ROLE(), owner), "owner cannot edit a farmhand's XP or recipes");
        assertFalse(chars.hasRole(chars.REGISTRAR_ROLE(), owner), "owner cannot create farmhands");
        assertFalse(questBook.hasRole(questBook.CATALOG_ROLE(), owner));
        assertFalse(projects.hasRole(projects.CATALOG_ROLE(), owner));
        assertFalse(board.hasRole(board.CATALOG_ROLE(), owner));
        assertFalse(drops.hasRole(drops.CATALOG_ROLE(), owner));
        assertFalse(cfg.hasRole(cfg.CATALOG_ADMIN_ROLE(), owner));
        assertTrue(questBook.hasRole(questBook.CATALOG_ROLE(), admin), "paying content goes through the timelock");
        assertTrue(projects.hasRole(projects.CATALOG_ROLE(), admin));
        // catalog roles that cannot create value stay with the owner: items, recipes (E-checked), Pim's stock
        assertTrue(reg.hasRole(reg.CATALOG_ADMIN(), owner));
        assertTrue(book.hasRole(book.CATALOG_ADMIN(), owner));
        assertTrue(shop.hasRole(shop.CATALOG_ROLE(), owner));
        assertTrue(cfg.hasRole(cfg.ECONOMY_ROLE(), mayor));
        assertEq(d.timelock.getMinDelay(), 48 hours);
    }

    function test_catalogAndWiringLoaded() public view {
        assertEq(reg.itemCount(), 106);
        assertEq(book.recipeCount(), 52);
        assertEq(cfg.eventCount(), 8);
        assertEq(reg.drops(2).length, 4);
        assertEq(address(drops.router()), address(router));
        assertEq(router.requester(), address(drops));
        assertTrue(chars.hasRole(chars.REGISTRAR_ROLE(), address(game)));
        assertTrue(game.hasRole(game.MODULE_ROLE(), address(workshop)));
        assertTrue(game.hasRole(game.MODULE_ROLE(), address(home)));
        assertFalse(game.hasRole(game.MODULE_ROLE(), address(board)), "Board never touches Ember");
        assertTrue(drops.hasRole(drops.COLLECTOR_ROLE(), address(game)));
        assertEq(shop.pimOffer()[0] != 0, true);
        assertEq(projects.projectCount(), 3);
        assertEq(questBook.questCount(), 23);
        assertTrue(questBook.hasRole(questBook.QUEST_ROLE(), mayor));
        assertTrue(game.hasRole(game.PROJECT_ROLE(), address(projects)));
    }

    function test_upgradeOnlyThroughTheTimelockAfter48h() public {
        Board next = new Board(chars, board.gameItems(), reg, cfg, game, [WHEAT, STONE, WOOD]);
        bytes memory call = abi.encodeCall(board.upgradeToAndCall, (address(next), ""));
        vm.prank(owner);
        vm.expectRevert(); // not directly, even for the owner
        board.upgradeToAndCall(address(next), "");

        vm.prank(owner);
        d.timelock.schedule(address(board), 0, call, bytes32(0), bytes32(0), 48 hours);
        vm.warp(block.timestamp + 47 hours);
        vm.prank(owner);
        vm.expectRevert(); // too early: players get two days to see it coming
        d.timelock.execute(address(board), 0, call, bytes32(0), bytes32(0));
        vm.warp(1_800_000_000 + 48 hours);
        vm.prank(owner);
        d.timelock.execute(address(board), 0, call, bytes32(0), bytes32(0));
        bytes32 impl = vm.load(address(board), 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc);
        assertEq(address(uint160(uint256(impl))), address(next), "upgraded after the delay");
    }
}
