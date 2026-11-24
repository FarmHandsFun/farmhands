// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {GameFixture} from "./GameFixture.sol";
import {GameActions} from "../src/GameActions.sol";
import {QuestBook} from "../src/QuestBook.sol";
import {QuestBoard} from "../src/QuestBoard.sol";
import {Drops} from "../src/Drops.sol";

/// @dev A Keeper that is a contract and tries to re-enter the game when its VRF refund arrives.
contract Reenterer {
    GameActions internal game;
    bool internal reenter;

    constructor(GameActions game_) {
        game = game_;
    }

    function claim() external {
        game.claim(1);
    }

    function work(GameActions.WorkOp[] calldata ops, bool reenter_) external payable {
        reenter = reenter_;
        game.work{value: msg.value}(ops);
    }

    /// @dev On the refund, harvest slot 1 too: a second drop roll inside the first one's callback.
    receive() external payable {
        if (!reenter) return;
        reenter = false;
        GameActions.WorkOp[] memory ops = new GameActions.WorkOp[](1);
        ops[0] = GameActions.WorkOp(1, 1, 0);
        game.work(ops);
    }
}

/// @dev Quest and Drops paths the audit found untested (finding 4) plus repeatable errands (finding 3).
contract QuestPathsTest is GameFixture {
    uint16 internal constant BOUNTY_WEEK1 = 10;
    uint16 internal constant BOUNTY_CURRENT = 23;
    uint32 internal a;
    uint256 internal t = 1_800_000_000;

    function setUp() public override {
        super.setUp();
        a = _claim(alice, FARMER);
    }

    function _chain() internal returns (uint16) {
        QuestBook.Quest memory q;
        (q.kind, q.factorBps, q.durationSec) = (4, 11_000, 14 days);
        QuestBook.Step[] memory s = new QuestBook.Step[](1);
        s[0].kind = 2;
        s[0].ref = [BREAD, BREAD, BREAD];
        s[0].qty = [uint32(2), 2, 2];
        vm.prank(mayor);
        return questBook.createQuest(q, s);
    }

    function test_atMostTwoChainsAndACooldownAfterAbandoning() public {
        uint16 c1 = _chain();
        uint16 c2 = _chain();
        uint16 c3 = _chain();
        vm.startPrank(alice);
        quests.accept(c1);
        quests.accept(c2);
        vm.expectRevert(QuestBoard.LogFull.selector);
        quests.accept(c3);
        quests.abandon(c1);
        vm.expectRevert(QuestBoard.LogFull.selector);
        quests.accept(c3); // 24h cooldown after dropping a chain
        vm.stopPrank();
        t += 1 days;
        vm.warp(t);
        _give(alice, BREAD, 2);
        vm.startPrank(alice);
        quests.accept(c3);
        quests.submit(c2); // a finished chain frees its place
        vm.stopPrank();
        assertEq(quests.chainCount(a), 1);
        assertEq(quests.logCount(a), 1);
    }

    function test_weekOneBountyClosesSevenDaysAfterOpening() public {
        vm.prank(owner);
        projects.startChapters();
        t += 8 days;
        vm.warp(t);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(QuestBoard.NotAvailable.selector, BOUNTY_WEEK1));
        quests.accept(BOUNTY_WEEK1);
    }

    function test_currentProjectBountyCountsTheOpenProject() public {
        vm.prank(alice);
        quests.accept(BOUNTY_CURRENT);
        _give(alice, CUT_STONE, 6);
        vm.prank(alice);
        projects.donate(CUT_STONE, 6); // 60E to whatever project is open (the Grand Barn)
        uint256 marks = items.inventoryOf(alice, MARKS);
        vm.prank(alice);
        quests.submit(BOUNTY_CURRENT);
        assertTrue(quests.progress(a, BOUNTY_CURRENT).done);
        assertEq(items.inventoryOf(alice, MARKS) - marks, 20_000);
    }

    function test_errandsComeBackOnAnotherDayAndStartOver() public {
        QuestBook.Quest memory q;
        (q.kind, q.factorBps, q.durationSec) = (3, 11_000, 48 hours);
        QuestBook.Step[] memory s = new QuestBook.Step[](1);
        s[0].kind = 2;
        s[0].ref = [BREAD, BREAD, BREAD];
        s[0].qty = [uint32(2), 2, 2];
        vm.startPrank(mayor);
        uint16 e = questBook.createQuest(q, s);
        uint16[] memory pool = new uint16[](1);
        pool[0] = e;
        questBook.publishErrandPool(uint32(t / 1 days), pool);
        questBook.publishErrandPool(uint32(t / 1 days + 1), pool);
        vm.stopPrank();

        _give(alice, BREAD, 2);
        vm.startPrank(alice);
        quests.accept(e);
        quests.submit(e);
        vm.expectRevert(abi.encodeWithSelector(QuestBoard.NotAvailable.selector, e));
        quests.accept(e); // once a day
        vm.stopPrank();
        t += 1 days;
        vm.warp(t);
        vm.prank(alice);
        quests.accept(e);
        assertEq(quests.progress(a, e).step, 0, "starts over: no free completion");
        uint256 bread = items.inventoryOf(alice, BREAD);
        vm.prank(alice);
        quests.submit(e);
        assertEq(bread - items.inventoryOf(alice, BREAD), 2, "the second run costs the bread again");
    }

    function test_reentryThroughTheVrfRefundCannotQueueASecondRoll() public {
        Reenterer bot = new Reenterer(game);
        agentId.set(address(bot), "bot");
        bot.claim();
        uint32 id = chars.charOf(address(bot));
        vm.deal(address(this), 1 ether);
        GameActions.WorkOp[] memory ops = new GameActions.WorkOp[](2);
        ops[0] = GameActions.WorkOp(0, 2, WHEAT);
        ops[1] = GameActions.WorkOp(1, 2, WHEAT);
        bot.work(ops, false);
        t += 120;
        vm.warp(t);
        GameActions.WorkOp[] memory one = new GameActions.WorkOp[](1);
        one[0] = GameActions.WorkOp(0, 1, 0);
        // the nested harvest reaches Drops again, which refuses re-entry: the refund fails and so does everything
        vm.expectRevert(Drops.RefundFailed.selector);
        bot.work{value: 1e15}(one, true);
        assertEq(drops.pending(id)[0].collects, 0, "nothing queued");
        bot.work{value: 1e15}(one, false); // a well-behaved contract Keeper gets its refund
        assertEq(drops.pending(id)[0].collects, 1);
        assertEq(address(drops).balance, 0);
    }
}
