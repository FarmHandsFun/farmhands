// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {GameFixture} from "./GameFixture.sol";
import {ProjectBoard} from "../src/ProjectBoard.sol";
import {GameActions} from "../src/GameActions.sol";

contract ProjectBoardTest is GameFixture {
    uint16 internal constant BRICK = 25;
    uint16 internal constant PUMPKIN = 7;
    uint16 internal constant CLOTH = 21;
    uint16 internal constant ROPE = 34;
    uint16 internal constant R_SCARECROW = 46;
    uint16 internal constant R_STONE_STATUE = 47;
    uint16 internal constant MINIATURE_MILL = 79;
    uint32 internal a;
    uint32 internal b;

    function setUp() public override {
        super.setUp();
        a = _claim(alice, FARMER);
        b = _claim(bob, MINER);
    }

    /// @dev Fills the open bundle with alice's donations (items minted for the test).
    function _fillBundle(address who) internal {
        vm.prank(who);
        projects.poke(); // opens it if nobody touched it yet
        ProjectBoard.BundleDef memory def = projects.bundleDef(projects.activeBundle());
        ProjectBoard.Live memory l = projects.live();
        for (uint256 k; k < 3 && def.items[k] != 0; ++k) {
            uint256 need = (l.requiredMilli[k] - l.donatedMilli[k] + 999) / 1000;
            if (need == 0) continue;
            _give(who, def.items[k], need);
            vm.prank(who);
            projects.donate(def.items[k], need);
        }
    }

    function _finishProject(address who) internal {
        uint8 p = projects.activeProject();
        while (projects.activeProject() == p) _fillBundle(who);
    }

    // ------------------------------------------------------------------ donations

    function test_firstBundleOpensAtTheMinimumValley() public {
        _give(alice, CUT_STONE, 20);
        uint256 marks = items.inventoryOf(alice, MARKS);
        vm.prank(alice);
        uint256 given = projects.donate(CUT_STONE, 20);
        ProjectBoard.Live memory l = projects.live();
        assertEq(l.requiredMilli[0], 1_286 * 10, "kappa x max(A_7d, 10)");
        assertEq(given, 13, "only what the bundle still needs");
        assertEq(items.inventoryOf(alice, CUT_STONE), 7, "the rest stays in the Pack");
        assertEq(items.inventoryOf(alice, MARKS) - marks, 13 * 10_000 / 2, "0.5 x E in Marks at once");
        assertEq(chars.character(a).farmXp, 13 * 10_000 * 3 / 2, "1.5 x E Farm Rank XP");
        assertEq(projects.contributedE(0, a), 130_000);

        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProjectBoard.BundleFull.selector, CUT_STONE));
        projects.donate(CUT_STONE, 1);
        vm.expectRevert(abi.encodeWithSelector(ProjectBoard.NotInBundle.selector, WHEAT));
        projects.donate(WHEAT, 1);
        vm.stopPrank();

        _give(alice, BRICK, 5);
        vm.prank(alice);
        projects.donate(BRICK, 5); // cut stone overshot by 0.14 units: the bundle must keep working
        projects.poke();
    }

    function test_bundlesOpenOneByOne() public {
        _fillBundle(alice);
        assertGt(projects.bundleCompletedAt(0), 0);
        assertEq(projects.activeBundle(), 1, "Walls");
        assertEq(projects.live().openedAt, 0, "opens on first touch, with the valley size of that moment");
        assertEq(projects.activeProject(), 0);
    }

    function test_bundleRewardIsClaimedByContributorsOnly() public {
        _fillBundle(alice);
        vm.prank(bob);
        vm.expectRevert(ProjectBoard.NothingToClaim.selector);
        projects.claimBundleReward(0);
        vm.prank(alice);
        projects.claimBundleReward(0);
        assertTrue(chars.knows(a, R_STONE_STATUE), "Foundation teaches the Stone Statue");
        assertEq(items.inventoryOf(alice, BREAD), 3 + 3);
        vm.prank(alice);
        vm.expectRevert(ProjectBoard.NothingToClaim.selector);
        projects.claimBundleReward(0);
    }

    // ------------------------------------------------------------------ completion & tiers

    function test_grandBarnUnlocksTheValleyAndScarecrowForEveryone() public {
        _finishProject(alice);
        assertEq(projects.activeProject(), 1, "the Old Mill opens right away");
        assertTrue(game.effects() & game.EFFECT_STOREHOUSE() != 0);
        assertTrue(game.effects() & game.EFFECT_QUARTERMASTER() != 0);
        assertEq(game.gatherBonus(game.BONUS_PROF_CYCLE(), FARMER), 500, "crops grow 5% faster");
        assertEq(home.storageCapacity(b), 16, "Valley Storehouse for everyone");

        // bob gave nothing, yet the Scarecrow recipe is open to every Keeper now
        _give(bob, PUMPKIN, 1);
        _give(bob, CLOTH, 2);
        _give(bob, PLANK, 2);
        _give(bob, ROPE, 1);
        vm.prank(bob);
        workshop.craft(R_SCARECROW, 1);
    }

    function test_tiersAreAbsoluteAndCumulative() public {
        _finishProject(alice); // ~3,300E: Bronze and Silver
        uint256 slots = board.slotsFor(a);
        vm.prank(alice);
        projects.claimTier(0);
        assertTrue(chars.hasBadge(a, 3) && chars.hasBadge(a, 4), "Grand Barn Bronze + Silver");
        assertFalse(chars.hasBadge(a, 5));
        assertEq(board.slotsFor(a), slots + 1, "Silver: +1 Notice Board slot");
        vm.prank(alice);
        vm.expectRevert(ProjectBoard.NothingToClaim.selector);
        projects.claimTier(0);
        vm.prank(bob);
        vm.expectRevert(ProjectBoard.NothingToClaim.selector);
        projects.claimTier(0);

        vm.prank(alice);
        vm.expectRevert(ProjectBoard.NothingToClaim.selector);
        projects.claimTier(1); // the Old Mill isn't finished
        _finishProject(alice); // ~5,700E: Gold
        vm.prank(alice);
        projects.claimTier(1);
        assertTrue(chars.hasBadge(a, 8), "Old Mill Gold");
        assertEq(game.charState(a).workSlots, 7, "Gold: +1 work slot");
        assertEq(items.inventoryOf(alice, MINIATURE_MILL), 1, "and the exclusive decor");
        assertEq(workshop.projects().activeProject(), 2);
    }

    // ------------------------------------------------------------------ requirement only falls

    function test_catchUpNearChapterEndOnce() public {
        vm.prank(owner);
        projects.startChapters();
        _give(alice, CUT_STONE, 2);
        vm.prank(alice);
        projects.donate(CUT_STONE, 2); // opens Foundation, then nobody else helps
        vm.warp(1_800_000_000 + 24 days); // 6 days left in Chapter 1
        projects.poke();
        ProjectBoard.Live memory l = projects.live();
        assertTrue(l.catchUpUsed);
        assertEq(l.requiredMilli[0], 2_000 + (12_860 - 2_000) * 3 / 4, "-25% of what is left");
        uint64 after1 = l.requiredMilli[0];
        projects.poke();
        assertEq(projects.live().requiredMilli[0], after1, "only once per bundle");
    }

    function test_requirementFallsWithTheValleyButNeverRises() public {
        // 15 Keepers work every day for a week: A_7d = 15
        address[] memory k = new address[](15);
        for (uint256 i; i < 15; ++i) {
            k[i] = makeAddr(string(abi.encode("keeper", i)));
            agentId.set(k[i], string(abi.encodePacked("k", vm.toString(i))));
            _claim(k[i], FARMER);
        }
        uint256 t = 1_800_000_000;
        for (uint256 day; day < 7; ++day) {
            for (uint256 i; i < 15; ++i) {
                vm.prank(k[i]);
                game.work(new GameActions.WorkOp[](0)); // any work batch counts the Keeper as active
            }
            t += 1 days;
            vm.warp(t);
        }
        projects.poke(); // opens Foundation for a valley of 15
        assertEq(projects.live().requiredMilli[0], 1_286 * 15);
        _give(alice, CUT_STONE, 5);
        vm.prank(alice);
        projects.donate(CUT_STONE, 5);

        t += 7 days; // everyone stopped: A_7d falls back to the minimum of 10
        vm.warp(t);
        projects.poke();
        uint256 req = 1_286 * 15;
        uint256 expect = 5_000 + (req - 5_000) * (1_286 * 10) / req; // what was left shrinks in proportion
        assertEq(projects.live().requiredMilli[0], expect);

        for (uint256 day; day < 7; ++day) {
            for (uint256 i; i < 15; ++i) {
                vm.prank(k[i]);
                game.work(new GameActions.WorkOp[](0));
            }
            t += 1 days;
            vm.warp(t);
        }
        projects.poke(); // the valley grew again: the open bundle keeps its lower requirement
        assertEq(projects.live().requiredMilli[0], expect);
    }

    function _bundleCount() internal view returns (uint256 n) {
        uint256 last = projects.projectCount() - 1;
        ProjectBoard.ProjectDef memory d = projects.projectDef(uint8(last));
        n = uint256(d.firstBundle) + d.bundleCount;
    }

    function test_onlyCatalogAddsProjectsAndGuardianStartsChapters() public {
        ProjectBoard.ProjectDef memory p;
        ProjectBoard.BundleDef[] memory none = new ProjectBoard.BundleDef[](0);
        vm.prank(alice);
        vm.expectRevert();
        projects.addProject(p, none);
        vm.prank(owner);
        vm.expectRevert(); // projects pay rewards: the owner alone can't add them
        projects.addProject(p, none);
        vm.prank(admin);
        vm.expectRevert(ProjectBoard.BadProject.selector);
        projects.addProject(p, none);

        // a bonus kind GameActions doesn't know would make the last donation revert forever
        ProjectBoard.BundleDef[] memory one = new ProjectBoard.BundleDef[](1);
        one[0].items[0] = BRICK;
        one[0].kappaMilli[0] = 1_000;
        p.firstBundle = uint8(_bundleCount());
        p.bundleCount = 1;
        (p.bonusKind[0], p.bonusBps[0]) = (3, 500);
        vm.prank(admin);
        vm.expectRevert(ProjectBoard.BadProject.selector);
        projects.addProject(p, one);
        p.bonusKind[0] = 2;
        vm.prank(admin);
        projects.addProject(p, one);
        vm.prank(alice);
        vm.expectRevert();
        projects.startChapters();
    }
}
