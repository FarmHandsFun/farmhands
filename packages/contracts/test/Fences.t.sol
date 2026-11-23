// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {GameFixture} from "./GameFixture.sol";
import {QuestBook} from "../src/QuestBook.sol";
import {ProjectBoard} from "../src/ProjectBoard.sol";
import {Board} from "../src/Board.sol";
import {Drops} from "../src/Drops.sol";
import {Shop} from "../src/Shop.sol";
import {ItemRegistry} from "../src/ItemRegistry.sol";

/// @dev Even the timelock can't publish content that creates value out of nothing (audit finding 1, layer A).
contract FencesTest is GameFixture {
    uint16 internal constant RUBY = 70;
    uint16 internal constant GEM_HOE = 45;
    uint16 internal constant SCROLL_DYE = 89;
    uint16 internal constant LANTERN = 61;
    uint16 internal constant CRATE = 63;
    uint16 internal constant MINIATURE_MILL = 79;
    uint16 internal constant HEARTWOOD_THRONE = 77;

    function _visitQuest() internal pure returns (QuestBook.Quest memory q, QuestBook.Step[] memory s) {
        q.kind = 1; // MAIN
        s = new QuestBook.Step[](1);
        s[0].kind = 4; // VISIT
    }

    function test_catalogQuestRewardsHaveCeilings() public {
        (QuestBook.Quest memory q, QuestBook.Step[] memory s) = _visitQuest();
        vm.startPrank(admin);
        q.rewardItems[0] = RUBY;
        q.rewardQty[0] = 1;
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidItem.selector, RUBY));
        questBook.addCatalogQuest(q, s); // rare finds are never content rewards
        q.rewardItems[0] = SCROLL_DYE;
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidItem.selector, SCROLL_DYE));
        questBook.addCatalogQuest(q, s);
        q.rewardItems[0] = LANTERN;
        q.rewardQty[0] = 5; // 165E of lanterns
        vm.expectRevert(QuestBook.BadQuest.selector);
        questBook.addCatalogQuest(q, s);
        (q, s) = _visitQuest();
        q.marksMilli = 200_001;
        vm.expectRevert(QuestBook.BadQuest.selector);
        questBook.addCatalogQuest(q, s);
        (q, s) = _visitQuest();
        q.xp = 1_001;
        vm.expectRevert(QuestBook.BadQuest.selector);
        questBook.addCatalogQuest(q, s);
        (q, s) = _visitQuest(); // at the ceilings: accepted
        (q.marksMilli, q.xp, q.rewardItems[0], q.rewardQty[0]) = (200_000, 1_000, LANTERN, 4);
        questBook.addCatalogQuest(q, s);
        vm.stopPrank();
    }

    function test_projectRewardsHaveCeilings() public {
        ProjectBoard.ProjectDef memory p;
        p.firstBundle = uint8(9 + 3); // 12 bundles already in the catalog
        p.bundleCount = 1;
        ProjectBoard.BundleDef[] memory b = new ProjectBoard.BundleDef[](1);
        b[0].items[0] = WHEAT;
        b[0].kappaMilli[0] = 1_000;
        b[0].rewardItems[0] = GEM_HOE;
        b[0].rewardQty[0] = 1;
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(ItemRegistry.InvalidItem.selector, GEM_HOE));
        projects.addProject(p, b); // no tools
        b[0].rewardItems[0] = CRATE;
        b[0].rewardQty[0] = 5; // 220E
        vm.expectRevert(ProjectBoard.BadProject.selector);
        projects.addProject(p, b);
        b[0].rewardQty[0] = 4;
        p.goldDecor = HEARTWOOD_THRONE; // a showpiece worth far more than 200E
        vm.expectRevert(ProjectBoard.BadProject.selector);
        projects.addProject(p, b);
        p.goldDecor = MINIATURE_MILL;
        projects.addProject(p, b);
        vm.stopPrank();
    }

    function test_poolScrollsAndPimHaveFences() public {
        uint16[] memory one = new uint16[](1);
        uint16[] memory w = new uint16[](1);
        uint8[] memory r = new uint8[](1);
        (one[0], w[0]) = (RUBY, 10_000);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(Board.BadPoolItem.selector, RUBY));
        board.addPoolItems(one, w, r); // a ruby order would pay ~2,000 Marks

        one[0] = RUBY;
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(Drops.NotAScroll.selector, RUBY));
        drops.addScrolls(one); // "any scroll" can only ever be a scroll

        one[0] = HEARTWOOD_THRONE;
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Shop.NotOffered.selector, HEARTWOOD_THRONE));
        shop.addPimStock(one); // Pim sells plain decor only

    }
}
