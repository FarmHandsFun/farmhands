// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {GameFixture} from "./GameFixture.sol";
import {GameActions} from "../src/GameActions.sol";
import {Homestead} from "../src/Homestead.sol";

contract HomesteadTest is GameFixture {
    uint16 internal constant CLOTH = 21;
    uint16 internal constant ROPE = 34;
    uint16 internal constant FENCE = 57;
    uint16 internal constant LANTERN = 61;
    uint16 internal constant CRATE = 63;
    uint32 internal a;

    function setUp() public override {
        super.setUp();
        a = _claim(alice, FARMER);
        bytes32 writer = chars.WRITER_ROLE();
        vm.prank(admin);
        chars.grantRole(writer, admin);
    }

    function _one(uint16 item, uint256 qty) internal pure returns (uint16[] memory ids, uint256[] memory qtys) {
        ids = new uint16[](1);
        qtys = new uint256[](1);
        (ids[0], qtys[0]) = (item, qty);
    }

    function _stash(uint16 item, uint256 qty) internal {
        (uint16[] memory ids, uint256[] memory qtys) = _one(item, qty);
        vm.prank(alice);
        home.stash(ids, qtys);
    }

    // ------------------------------------------------------------------ storage

    function test_storageNeedsCratesOrTheStorehouse() public {
        _give(alice, WHEAT, 10);
        (uint16[] memory ids, uint256[] memory qtys) = _one(WHEAT, 10);
        vm.prank(alice);
        vm.expectRevert(Homestead.StorageFull.selector);
        home.stash(ids, qtys);

        uint256 effect = game.EFFECT_STOREHOUSE();
        vm.prank(project);
        game.unlockEffect(effect);
        assertEq(home.storageCapacity(a), 16);
        _stash(WHEAT, 10);
        assertEq(items.storedOf(alice, WHEAT), 10);
        assertEq(items.packOf(alice, WHEAT), 0);
        assertEq(home.farm(a).storageUsed, 1);
        assertEq(game.emberOf(a), 99_000, "one Ember per trip");

        vm.prank(alice);
        home.unstash(ids, qtys);
        assertEq(items.packOf(alice, WHEAT), 10);
        assertEq(home.farm(a).storageUsed, 0);
    }

    function test_cratesAddStorageAndCantLeaveWhileFull() public {
        _give(alice, CRATE, 5);
        _give(alice, MARKS, 1_000_000);
        for (uint8 i; i < 4; ++i) {
            vm.prank(alice);
            home.placeDecor(CRATE, i);
        }
        assertEq(home.storageCapacity(a), 16, "4 Crates x 4 slots");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Homestead.TooManyPlaced.selector, CRATE));
        home.placeDecor(CRATE, 4);

        _give(alice, STONE, 99 * 16);
        _stash(STONE, 99 * 16);
        vm.prank(alice);
        vm.expectRevert(Homestead.StorageInUse.selector);
        home.removeDecor(0);
    }

    // ------------------------------------------------------------------ decor & Charm

    function test_decorFeeCharmAndRemoval() public {
        _give(alice, LANTERN, 1);
        uint256 marks = items.inventoryOf(alice, MARKS);
        vm.prank(alice);
        home.placeDecor(LANTERN, 0);
        uint256 fee = uint256(reg.item(LANTERN).energyMilli) * 3_000 / 10_000;
        assertEq(marks - items.inventoryOf(alice, MARKS), fee, "30% of E");
        assertEq(game.charState(a).charm, 4);
        assertEq(items.inventoryOf(alice, LANTERN), 0);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Homestead.BadPlot.selector, 0));
        home.placeDecor(LANTERN, 0); // occupied
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Homestead.BadPlot.selector, 8));
        home.placeDecor(LANTERN, 8); // only 8 plots before upgrades
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Homestead.NotDecor.selector, WHEAT));
        home.placeDecor(WHEAT, 1);

        vm.prank(alice);
        home.removeDecor(0);
        assertEq(items.inventoryOf(alice, LANTERN), 1, "decor comes back");
        assertEq(game.charState(a).charm, 0);
    }

    function test_charmSpeedsEmberRegenWithinTheCap() public {
        _startAll(alice, 6, WHEAT); // 64 Ember
        uint256 t = 1_800_000_000; // the fixture's start time (via-ir caches block.timestamp across warps)
        vm.warp(t + 1 hours);
        uint256 plain = game.emberOf(a) - 64_000;
        // 10 Charm = +1% regen
        _give(alice, LANTERN, 3);
        _give(alice, MARKS, 1_000_000);
        vm.startPrank(alice);
        home.placeDecor(LANTERN, 0);
        home.placeDecor(LANTERN, 1);
        home.placeDecor(LANTERN, 2);
        vm.stopPrank();
        uint32 before = game.emberOf(a);
        vm.warp(t + 2 hours);
        uint256 boosted = game.emberOf(a) - before;
        assertEq(plain, uint256(3600) * 100_000 / 1 days);
        assertEq(boosted, uint256(3600) * 100_000 * 10_120 / (1 days * 10_000), "12 Charm: +1.2%");
    }

    // ------------------------------------------------------------------ upgrades

    function test_workSlotUpgradeNeedsRankMarksAndGoods() public {
        Homestead.Upgrade memory u = home.workUpgrade(0);
        assertEq(u.to, 9);
        assertEq(u.rank, 8);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Homestead.RankTooLow.selector, 8));
        home.upgradeSlots();

        uint64 xp = chars.rankThreshold(8);
        vm.prank(admin);
        chars.addFarmXp(a, xp);
        _give(alice, MARKS, 300_000);
        _give(alice, PLANK, 20);
        _give(alice, CUT_STONE, 10);
        vm.prank(alice);
        home.upgradeSlots();
        assertEq(game.charState(a).workSlots, 9);
        assertEq(home.decorPlots(a), 12, "+4 decor plots per work upgrade");
        assertEq(items.inventoryOf(alice, PLANK), 0);
        vm.prank(alice);
        game.work(_op(8, 2, WHEAT)); // the new slot works
    }

    function test_packUpgradeAndGoldReward() public {
        _give(alice, MARKS, 150_000);
        _give(alice, CLOTH, 10);
        _give(alice, ROPE, 4);
        vm.prank(alice);
        home.upgradePack();
        assertEq(game.charState(a).packTier, 1);
        assertEq(game.packCapacity(1), 20);

        vm.prank(project);
        home.grantGold(a);
        assertEq(game.charState(a).workSlots, 7, "Gold: +1 permanent work slot");
        assertEq(home.storageCapacity(a), 8, "and +8 storage");
        vm.prank(alice);
        vm.expectRevert();
        home.grantGold(a);
        for (uint256 i; i < 20; ++i) {
            vm.prank(project);
            home.grantGold(a); // never reverts, even past the slot cap
        }
        assertEq(game.charState(a).workSlots, 24);
    }

    function test_capacityHooksOnlyGrowAndOnlyForModules() public {
        vm.prank(alice);
        vm.expectRevert();
        game.setCapacity(a, 18, 3);
        vm.prank(address(home));
        vm.expectRevert(GameActions.BadAmount.selector);
        game.setCapacity(a, 5, 0); // never shrinks
    }

    function test_switchProfession() public {
        _give(alice, MARKS, 500_000);
        vm.prank(alice);
        vm.expectRevert(Homestead.BadAmount.selector);
        home.switchProfession(FARMER);
        vm.prank(alice);
        home.switchProfession(MINER);
        assertEq(chars.professionOf(a), MINER);
        assertEq(items.inventoryOf(alice, MARKS), 50_000, "500 Marks");
        vm.prank(alice);
        game.work(_op(0, 2, STONE)); // works as a Miner (bare-handed until a pickaxe is equipped)
    }

    function test_noSwitchToAProfessionGameActionsCantPlayYet() public {
        vm.prank(admin);
        chars.enableProfessions(4); // the timelock opened it first, before the GameActions upgrade
        _give(alice, MARKS, 500_000);
        uint256 marks = items.inventoryOf(alice, MARKS);
        vm.prank(alice);
        vm.expectRevert(Homestead.BadAmount.selector);
        home.switchProfession(4);
        assertEq(items.inventoryOf(alice, MARKS), marks, "no Marks burned");
        assertEq(chars.professionOf(a), FARMER);
    }
}
