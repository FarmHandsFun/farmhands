// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {GameFixture} from "./GameFixture.sol";
import {GameActions} from "../src/GameActions.sol";
import {QuestBook} from "../src/QuestBook.sol";
import {QuestBoard} from "../src/QuestBoard.sol";
import {ProjectBoard} from "../src/ProjectBoard.sol";

contract QuestBoardTest is GameFixture {
    // quest ids: catalog order in quests.json (tutorial 1-5, Market Day 6, acts 7-9, week-1 bounty 10, fallback 11-23)
    uint16 internal constant TUT_HARVEST = 1;
    uint16 internal constant TUT_BOARD = 2;
    uint16 internal constant TUT_WORKSHOP = 3;
    uint16 internal constant TUT_EMBER = 4;
    uint16 internal constant TUT_TOUR = 5;
    uint16 internal constant MARKET_DAY = 6;
    uint16 internal constant ACT_1 = 7;
    uint16 internal constant BARN_OATH = 11; // badge id
    uint16 internal constant LANTERN = 61;
    uint96 internal constant P = 1e12; // a valid price tick
    uint32 internal a;
    uint32 internal b;
    uint256 internal t = 1_800_000_000;

    function setUp() public override {
        super.setUp();
        a = _claim(alice, FARMER);
        b = _claim(bob, MINER);
        bytes32 writer = chars.WRITER_ROLE();
        vm.prank(admin);
        chars.grantRole(writer, admin);
        vm.deal(alice, 1 ether);
        vm.deal(bob, 1 ether);
    }

    function _rankUp(uint32 id, uint8 rank) internal {
        uint64 xp = chars.rankThreshold(rank);
        vm.prank(admin);
        chars.addFarmXp(id, xp);
    }

    /// @dev Tock's whole chain in the first session: harvest, Tock's order, workshop, eat, visit Pim.
    function _tutorial() internal {
        _startAll(alice, 6, WHEAT);
        t += 120;
        vm.warp(t);
        _collectAll(alice, 6);
        vm.startPrank(alice);
        board.deliver(0, WHEAT, 2); // Tock's fixed first order
        workshop.craft(R_FLOUR, 1);
        game.eat(BREAD, 1);
        for (uint16 q = TUT_HARVEST; q <= TUT_TOUR; ++q) {
            quests.submit(q);
        }
        vm.stopPrank();
    }

    function _marketDay() internal {
        _rankUp(a, 5);
        _rankUp(b, 5);
        _give(bob, WHEAT, 1);
        vm.prank(bob);
        items.placeLimit(WHEAT, false, P, 1, false, 0, 0);
        vm.prank(alice);
        items.marketBuy{value: P}(WHEAT, 1, P);
        vm.prank(bob);
        items.placeLimit{value: P}(WHEAT, true, P, 1, false, 0, 0);
        vm.prank(alice);
        items.marketSell(WHEAT, 1, P);
        vm.prank(alice);
        quests.submit(MARKET_DAY);
    }

    // ------------------------------------------------------------------ tutorial

    function test_tocksTutorialFitsTheFirstSession() public {
        uint256 marks = items.inventoryOf(alice, MARKS);
        _tutorial();
        for (uint16 q = TUT_HARVEST; q <= TUT_TOUR; ++q) {
            assertTrue(quests.progress(a, q).done);
        }
        assertEq(items.inventoryOf(alice, MARKS) - marks, 15_000 + 20_000 + 9_000, "Notice Board 15 + Tour 20 (+ Tock's order 9)");
        assertEq(quests.logCount(a), 0, "tutorials stay outside the Quest Log");
    }

    function test_tutorialCountsWorkDoneBeforeItsStep() public {
        _startAll(alice, 1, WHEAT);
        t += 120;
        vm.warp(t);
        _collectAll(alice, 1); // 2 wheat gathered before any quest was touched
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(QuestBoard.NotAvailable.selector, TUT_BOARD));
        quests.submit(TUT_BOARD); // order matters between quests …
        vm.prank(alice);
        quests.submit(TUT_HARVEST); // … but not within: the earlier harvest counts
        assertTrue(quests.progress(a, TUT_HARVEST).done);
    }

    function test_marketDayNeedsRankFiveAndOneTradeEachWay() public {
        _tutorial();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(QuestBoard.NotAvailable.selector, MARKET_DAY));
        quests.submit(MARKET_DAY);
        _marketDay();
        assertTrue(quests.progress(a, MARKET_DAY).done);
    }

    // ------------------------------------------------------------------ Founders' Path

    function test_actOneWalksTheValleyIntoTheGrandBarn() public {
        _tutorial();
        _marketDay();
        vm.prank(alice);
        quests.submit(ACT_1); // visit Mayor, then waits on 20 wheat gathered from now
        assertEq(quests.progress(a, ACT_1).step, 1);
        _harvestWheat(3); // ~36 wheat gathered from this step on
        _give(alice, CUT_STONE, 6);
        vm.prank(alice);
        projects.donate(CUT_STONE, 6); // 60E to the Grand Barn
        _give(alice, FLOUR, 6);
        vm.prank(alice);
        workshop.craft(R_BREAD, 3); // Farmers bake Bread for the builders
        vm.prank(alice);
        quests.submit(ACT_1);
        assertTrue(quests.progress(a, ACT_1).done, "act I done");
        assertTrue(chars.hasBadge(a, BARN_OATH), "Barn Oath");
        assertEq(items.inventoryOf(alice, LANTERN), 1);
    }

    /// @dev readySteps tells an agent whether submit would do anything: it must match what submit then clears.
    function _submitMatchesReady(uint16 q) internal returns (uint256 cleared) {
        uint256 ready = quests.readySteps(a, q);
        uint8 before = quests.progress(a, q).step;
        vm.prank(alice);
        quests.submit(q);
        QuestBoard.Progress memory p = quests.progress(a, q);
        cleared = p.done && !p.active ? questBook.steps(q).length - before : p.step - before;
        assertEq(cleared, ready, "readySteps == steps submit cleared");
        assertEq(quests.readySteps(a, q), 0, "nothing left to clear right after");
    }

    function test_readyStepsPredictsSubmit() public {
        assertEq(quests.readySteps(a, MARKET_DAY), 0, "rank too low: not open");
        _tutorial();
        _marketDay();
        assertEq(_submitMatchesReady(ACT_1), 1, "visit the Mayor; 20 Wheat from now");
        _harvestWheat(3);
        _give(alice, CUT_STONE, 6);
        vm.prank(alice);
        projects.donate(CUT_STONE, 6);
        _give(alice, FLOUR, 6);
        vm.prank(alice);
        workshop.craft(R_BREAD, 3);
        assertEq(_submitMatchesReady(ACT_1), 4, "gather, contribute, craft, visit Lumen");
        assertTrue(quests.progress(a, ACT_1).done);
        (QuestBook.Quest memory q, QuestBook.Step[] memory st) = _errand(BREAD, 2);
        vm.prank(mayor);
        uint16 e = questBook.createQuest(q, st);
        assertEq(quests.readySteps(a, e), 0, "an errand not accepted counts nothing");
    }

    function test_switchingProfessionMidActOneCountsTheNewTarget() public {
        _tutorial();
        _marketDay();
        vm.prank(alice);
        quests.submit(ACT_1); // step 1 waits on 20 Wheat from now
        _harvestWheat(1); // some Wheat, not 20 yet
        _give(alice, MARKS, 500_000);
        vm.prank(alice);
        home.switchProfession(MINER);
        vm.prank(alice);
        quests.submit(ACT_1); // used to underflow: Stone (0) minus the Wheat baseline
        assertEq(quests.progress(a, ACT_1).step, 1, "now waits on 20 Stone from the switch");

        t += 12 hours;
        vm.warp(t);
        _collectAll(alice, 6);
        GameActions.WorkOp[] memory ops = new GameActions.WorkOp[](6);
        for (uint8 i; i < 6; ++i) ops[i] = GameActions.WorkOp(i, 2, STONE);
        vm.prank(alice);
        game.work(ops);
        for (uint8 i; i < 6; ++i) ops[i] = GameActions.WorkOp(i, 3, STONE);
        while (game.gatherCount(a, STONE) < 20) {
            t += 12 hours;
            vm.warp(t);
            vm.prank(alice);
            game.work(ops);
        }
        vm.prank(alice);
        quests.submit(ACT_1);
        assertEq(quests.progress(a, ACT_1).step, 2, "Stone cleared the step; the Grand Barn is next");
    }

    /// @dev `rounds` of collect + replant on 6 slots, 12h apart so Ember refills between them.
    function _harvestWheat(uint256 rounds) internal {
        for (uint256 i; i < rounds; ++i) {
            t += 12 hours;
            vm.warp(t);
            GameActions.WorkOp[] memory ops = new GameActions.WorkOp[](6);
            for (uint8 s; s < 6; ++s) {
                ops[s] = GameActions.WorkOp(s, 3, WHEAT);
            }
            vm.prank(alice);
            game.work(ops);
        }
    }

    function test_lateJoinerHandsTheMayorAnyGoods() public {
        _tutorial();
        _marketDay();
        vm.prank(alice);
        quests.submit(ACT_1);
        _fillGrandBarn(bob); // the project finishes before alice reaches her CONTRIBUTE step
        assertEq(projects.activeProject(), 1);
        _harvestWheat(3); // walk to the CONTRIBUTE step: 20 wheat gathered
        vm.prank(alice);
        quests.submit(ACT_1);
        assertEq(quests.progress(a, ACT_1).step, 2, "stuck on CONTRIBUTE: the Grand Barn is finished");

        uint16[] memory ids = new uint16[](1);
        uint256[] memory qty = new uint256[](1);
        (ids[0], qty[0]) = (WHEAT, 19); // 57E: not enough
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(QuestBoard.NotDeliverAny.selector, ACT_1));
        quests.submitDeliverAny(ACT_1, ids, qty);
        uint16[] memory tix = new uint16[](1);
        uint256[] memory tq = new uint256[](1);
        (tix[0], tq[0]) = (99, 60); // 60 lapsed Rainy Week tickets: worth nothing here
        _give(alice, 99, 60);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(QuestBoard.NotDeliverAny.selector, ACT_1));
        quests.submitDeliverAny(ACT_1, tix, tq);
        qty[0] = 20; // 60E of wheat for the Mayor
        _give(alice, WHEAT, 20);
        vm.prank(alice);
        quests.submitDeliverAny(ACT_1, ids, qty);
        assertEq(quests.progress(a, ACT_1).step, 3, "on to the next step");
    }

    function _fillGrandBarn(address who) internal {
        while (projects.activeProject() == 0) {
            projects.poke();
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
    }

    // ------------------------------------------------------------------ errands & the weekly budget

    function test_fallbackErrandsWhenTheMayorIsSilent() public {
        uint16[2] memory o = questBook.offers(a);
        assertTrue(o[0] >= 11 && o[0] <= 22 && o[1] >= 11 && o[1] <= 22 && o[0] != o[1], "two fallback errands");
        uint16 other = o[0] == 11 || o[1] == 11 ? 12 : 11;
        if (other == o[0] || other == o[1]) other = 13;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(QuestBoard.NotAvailable.selector, other));
        quests.accept(other); // not one of today's offers

        vm.prank(alice);
        quests.accept(o[0]);
        assertEq(quests.logCount(a), 1);
        uint256 e = _giveErrandGoods(o[0]);
        uint256 marks = items.inventoryOf(alice, MARKS);
        vm.prank(alice);
        quests.submit(o[0]);
        assertEq(items.inventoryOf(alice, MARKS) - marks, _min(e * 11_000 / 10_000, quests.weeklyQuestBudget()), "E x 1.1");
        assertEq(quests.logCount(a), 0);
    }

    function test_weeklyBudgetCutsMarksButNeverXp() public {
        uint256 budget = quests.weeklyQuestBudget();
        assertEq(budget, 45_000 * 7 * 2_500 / 10_000, "before any history: 25% of 45E x 7");
        uint16[2] memory o = questBook.offers(a);
        uint256 paid;
        for (uint256 i; i < 2; ++i) {
            vm.prank(alice);
            quests.accept(o[i]);
            _giveErrandGoods(o[i]);
            uint256 m = items.inventoryOf(alice, MARKS);
            vm.prank(alice);
            quests.submit(o[i]);
            paid += items.inventoryOf(alice, MARKS) - m;
        }
        assertLe(paid, budget, "never above the weekly budget");
        assertEq(quests.questMarksWeek(a, uint32(t / 7 days)), paid);
    }

    function test_errandsExpireAfter48h() public {
        uint16[2] memory o = questBook.offers(a);
        vm.prank(alice);
        quests.accept(o[0]);
        t += 49 hours;
        vm.warp(t);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(QuestBoard.Expired.selector, o[0]));
        quests.submit(o[0]);
        vm.prank(alice);
        quests.abandon(o[0]);
        assertEq(quests.logCount(a), 0);
    }

    function _giveErrandGoods(uint16 q) internal returns (uint256 e) {
        QuestBook.Step[] memory s = questBook.steps(q);
        for (uint256 i; i < s.length; ++i) {
            _give(alice, s[i].ref[0], s[i].qty[0]);
            e += uint256(reg.item(s[i].ref[0]).energyMilli) * s[i].qty[0];
        }
    }

    function _min(uint256 x, uint256 y) internal pure returns (uint256) {
        return x < y ? x : y;
    }

    // ------------------------------------------------------------------ the Mayor's fences

    function _errand(uint16 item, uint32 qty) internal pure returns (QuestBook.Quest memory q, QuestBook.Step[] memory s) {
        q.kind = 3;
        q.minRank = 1;
        q.factorBps = 11_000;
        q.durationSec = 48 hours;
        s = new QuestBook.Step[](1);
        s[0].kind = 2; // DELIVER
        s[0].ref = [item, item, item];
        s[0].qty = [qty, qty, qty];
    }

    function test_deliverAnyRespectsTheQuestDeadline() public {
        (QuestBook.Quest memory q, QuestBook.Step[] memory s) = _errand(BREAD, 2);
        q.kind = 4; // a Mayor chain whose step is the Grand Barn
        s[0].kind = 3; // CONTRIBUTE 6E
        s[0].ref = [uint16(0), 0, 0];
        s[0].qty = [uint32(6), 6, 6];
        vm.prank(mayor);
        uint16 chain = questBook.createQuest(q, s);
        vm.prank(alice);
        quests.accept(chain);
        _fillGrandBarn(bob); // finished before alice gave anything: DELIVER_ANY applies
        uint16[] memory ids = new uint16[](1);
        uint256[] memory qty = new uint256[](1);
        (ids[0], qty[0]) = (WHEAT, 2);
        _give(alice, WHEAT, 2);
        vm.warp(block.timestamp + 48 hours + 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(QuestBoard.Expired.selector, chain));
        quests.submitDeliverAny(chain, ids, qty);
    }

    function test_catalogErrandsArePaidByTheFormulaOnly() public {
        (QuestBook.Quest memory q, QuestBook.Step[] memory s) = _errand(BREAD, 2);
        q.factorBps = 0;
        q.marksMilli = 200_000; // fixed Marks would repeat every day, outside the weekly budget
        vm.startPrank(admin);
        vm.expectRevert(QuestBook.BadQuest.selector);
        questBook.addCatalogQuest(q, s);
        (q, s) = _errand(BREAD, 2);
        q.rewardItems[0] = BREAD;
        q.rewardQty[0] = 1;
        vm.expectRevert(QuestBook.BadQuest.selector);
        questBook.addCatalogQuest(q, s);
        (q, s) = _errand(BREAD, 2);
        questBook.addCatalogQuest(q, s); // the formula is fine
        vm.stopPrank();
    }

    function test_mayorContentStaysInsideTheFences() public {
        (QuestBook.Quest memory q, QuestBook.Step[] memory s) = _errand(BREAD, 2);
        vm.startPrank(mayor);
        q.marksMilli = 1;
        vm.expectRevert(QuestBook.BadQuest.selector);
        questBook.createQuest(q, s); // fixed Marks
        (q, s) = _errand(BREAD, 2);
        q.xp = 1_000;
        vm.expectRevert(QuestBook.BadQuest.selector);
        questBook.createQuest(q, s); // fixed XP
        (q, s) = _errand(BREAD, 2);
        q.rewardItems[0] = LANTERN;
        vm.expectRevert(QuestBook.BadQuest.selector);
        questBook.createQuest(q, s); // item rewards
        (q, s) = _errand(BREAD, 2);
        q.factorBps = 12_001;
        vm.expectRevert(QuestBook.BadQuest.selector);
        questBook.createQuest(q, s); // factor above 1.2
        (q, s) = _errand(BREAD, 20); // 420E
        vm.expectRevert(QuestBook.BadQuest.selector);
        questBook.createQuest(q, s);
        (q, s) = _errand(BREAD, 2);
        q.kind = 1; // MAIN
        vm.expectRevert(QuestBook.BadQuest.selector);
        questBook.createQuest(q, s);
        (q, s) = _errand(BREAD, 2);
        uint16 id = questBook.createQuest(q, s);
        uint16[] memory pool = new uint16[](1);
        pool[0] = id;
        questBook.publishErrandPool(uint32(t / 1 days), pool);
        vm.stopPrank();
        assertEq(questBook.offers(a)[0], id, "today's offers come from the Mayor's pool");
    }
}
