// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {EconomyConfig} from "../src/EconomyConfig.sol";
import {ItemRegistry} from "../src/ItemRegistry.sol";
import {IItemRegistry} from "../src/interfaces/IItemRegistry.sol";
import {detailsFor} from "./mocks/Mocks.sol";

contract EconomyConfigTest is Test {
    EconomyConfig internal cfg;
    ItemRegistry internal reg;
    uint16 internal constant ORE = 2;
    uint16 internal constant TICKET = 3;
    uint16 internal constant DECOR = 4;
    uint16 internal constant TICKET_2 = 5;
    address internal admin = makeAddr("admin");
    address internal guardian = makeAddr("guardian");
    address internal mayor = makeAddr("mayor");

    function setUp() public {
        vm.warp(1_800_000_000);
        reg = new ItemRegistry(admin, admin);
        IItemRegistry.Item[] memory its = new IItemRegistry.Item[](5);
        its[0] = IItemRegistry.Item(0, 0, IItemRegistry.ItemClass.MARKS, 0, false, false);
        its[1] = IItemRegistry.Item(5000, 99, IItemRegistry.ItemClass.T0, 2, true, true);
        its[2] = IItemRegistry.Item(1000, 0, IItemRegistry.ItemClass.TICKET, 0, false, false);
        its[3] = IItemRegistry.Item(60_000, 10, IItemRegistry.ItemClass.DECOR, 0, true, false);
        its[4] = IItemRegistry.Item(1000, 0, IItemRegistry.ItemClass.TICKET, 0, false, false);
        vm.prank(admin);
        reg.addItems(1, its, detailsFor(its));
        cfg = new EconomyConfig(admin, guardian, mayor, reg, _deploy(), _initial());
    }

    function _deploy() internal pure returns (EconomyConfig.DeployConfig memory) {
        return EconomyConfig.DeployConfig({
            marketRank: 5,
            minOrderValue: 1e12,
            eventLength: 7 days,
            listingFeeBase: 8_000,
            rerollFeeBase: 15_000,
            repairFeeBase: 8_000,
            decorFeeBpsBase: 3_000
        });
    }

    function _initial() internal pure returns (EconomyConfig.InitialParams memory) {
        return EconomyConfig.InitialParams({
            c: 20_000, f: 3_000, tauScale: 10_000, sinkScale: 10_000, dropScale: 10_000, waterPower: 1_000, questCap: 2_500
        });
    }

    function _one(EconomyConfig.Param p, uint32 v) internal {
        EconomyConfig.Param[] memory ps = new EconomyConfig.Param[](1);
        uint32[] memory vs = new uint32[](1);
        ps[0] = p;
        vs[0] = v;
        vm.prank(mayor);
        cfg.propose(ps, vs, keccak256("reason"));
    }

    function _live() internal {
        vm.prank(guardian);
        cfg.setGuardMode(EconomyConfig.GuardMode.LIVE);
    }

    function _event() internal pure returns (EconomyConfig.EventDef memory e) {
        e.growthBps = [uint16(8_000), 10_000, 10_000, 10_000, 10_000, 10_000]; // Rainy Week: crops grow 20% faster
        e.yieldBps = [uint16(10_000), 9_000, 10_000, 10_000, 10_000, 10_000]; //               mining yield −10%
        e.dropBps = [uint16(10_000), 10_000, 10_000, 10_000, 10_000, 10_000];
        e.foodBps = 10_000;
        e.ticketItem = TICKET;
        e.shopDecor = DECOR;
        e.shopPrice = 60;
    }

    // ------------------------------------------------------------------ deploy

    function test_initialValuesAndCoreInvariant() public view {
        assertEq(cfg.param(EconomyConfig.Param.C), 20_000);
        assertEq(cfg.param(EconomyConfig.Param.F), 3_000);
        assertEq(cfg.param(EconomyConfig.Param.MEDIAN_RANK), 1);
        assertEq(uint8(cfg.guardMode()), uint8(EconomyConfig.GuardMode.SHADOW), "Guard starts in shadow mode");
        assertGe(uint256(cfg.C_MIN()) * 10_000, uint256(cfg.M_MAX()) * cfg.B_MAX() + 2_000 * 10_000);
        assertEq(cfg.marketRank(), 5);
        assertEq(cfg.minOrderValue(), 1e12);
    }

    function test_initialValuesMustBeInBounds() public {
        EconomyConfig.InitialParams memory p = _initial();
        p.c = 19_999;
        vm.expectRevert(abi.encodeWithSelector(EconomyConfig.OutOfBounds.selector, EconomyConfig.Param.C, 19_999));
        new EconomyConfig(admin, guardian, mayor, reg, _deploy(), p);
    }

    // ------------------------------------------------------------------ proposals

    function test_shadowModeOnlyRecords() public {
        vm.expectEmit(true, false, false, true);
        emit EconomyConfig.ParamProposed(EconomyConfig.Param.TAU_SCALE, 10_000, 9_500, keccak256("reason"), false);
        _one(EconomyConfig.Param.TAU_SCALE, 9_500);
        assertEq(cfg.param(EconomyConfig.Param.TAU_SCALE), 10_000);
        _one(EconomyConfig.Param.TAU_SCALE, 1); // even absurd values are just recorded
        assertEq(cfg.param(EconomyConfig.Param.TAU_SCALE), 10_000);
    }

    function test_liveAppliesWithinTenPercent() public {
        _live();
        _one(EconomyConfig.Param.TAU_SCALE, 9_000);
        assertEq(cfg.param(EconomyConfig.Param.TAU_SCALE), 9_000);
        vm.warp(block.timestamp + 1 days);
        _one(EconomyConfig.Param.TAU_SCALE, 9_900); // +10% of 9,000
        assertEq(cfg.param(EconomyConfig.Param.TAU_SCALE), 9_900);
    }

    function test_liveRejectsBigStepsBoundsAndRepeats() public {
        _live();
        vm.expectRevert(abi.encodeWithSelector(EconomyConfig.StepTooLarge.selector, EconomyConfig.Param.TAU_SCALE, 10_000, 8_999));
        _one(EconomyConfig.Param.TAU_SCALE, 8_999);
        vm.expectRevert(abi.encodeWithSelector(EconomyConfig.OutOfBounds.selector, EconomyConfig.Param.C, 19_000));
        _one(EconomyConfig.Param.C, 19_000);
        _one(EconomyConfig.Param.C, 21_000);
        vm.expectRevert(abi.encodeWithSelector(EconomyConfig.AlreadyChangedThisEpoch.selector, EconomyConfig.Param.C));
        _one(EconomyConfig.Param.C, 21_500);
    }

    function test_batchIsAllOrNothingWhenLive() public {
        _live();
        EconomyConfig.Param[] memory ps = new EconomyConfig.Param[](2);
        uint32[] memory vs = new uint32[](2);
        ps[0] = EconomyConfig.Param.TAU_SCALE;
        vs[0] = 9_500;
        ps[1] = EconomyConfig.Param.F;
        vs[1] = 1_000; // out of bounds
        vm.prank(mayor);
        vm.expectRevert();
        cfg.propose(ps, vs, bytes32(0));
        assertEq(cfg.param(EconomyConfig.Param.TAU_SCALE), 10_000, "first change rolled back");
        vm.prank(mayor);
        vm.expectRevert(EconomyConfig.LengthMismatch.selector);
        cfg.propose(ps, new uint32[](1), bytes32(0));
    }

    function test_medianRankMovesAtMostThree() public {
        _live();
        _one(EconomyConfig.Param.MEDIAN_RANK, 4);
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(abi.encodeWithSelector(EconomyConfig.StepTooLarge.selector, EconomyConfig.Param.MEDIAN_RANK, 4, 8));
        _one(EconomyConfig.Param.MEDIAN_RANK, 8);
        _one(EconomyConfig.Param.MEDIAN_RANK, 7);
        assertEq(cfg.param(EconomyConfig.Param.MEDIAN_RANK), 7);
    }

    function test_onlyMayorProposes() public {
        EconomyConfig.Param[] memory ps = new EconomyConfig.Param[](0);
        vm.prank(guardian);
        vm.expectRevert();
        cfg.propose(ps, new uint32[](0), bytes32(0));
    }

    // ------------------------------------------------------------------ guardian

    function test_frozenAiIsRecordedOnlyAndVetoRestores() public {
        _live();
        _one(EconomyConfig.Param.SINK_SCALE, 11_000);
        vm.prank(guardian);
        vm.expectRevert(EconomyConfig.NotFrozen.selector);
        cfg.veto(EconomyConfig.Param.SINK_SCALE);
        vm.prank(guardian);
        cfg.freezeAI(true);
        vm.warp(block.timestamp + 1 days);
        _one(EconomyConfig.Param.SINK_SCALE, 12_000); // ignored while frozen
        assertEq(cfg.param(EconomyConfig.Param.SINK_SCALE), 11_000);
        vm.prank(guardian);
        cfg.veto(EconomyConfig.Param.SINK_SCALE);
        assertEq(cfg.param(EconomyConfig.Param.SINK_SCALE), 10_000);
        vm.prank(guardian);
        vm.expectRevert(EconomyConfig.NothingToVeto.selector);
        cfg.veto(EconomyConfig.Param.SINK_SCALE);
    }

    function test_vetoNeedsAChange() public {
        vm.prank(guardian);
        cfg.freezeAI(true);
        vm.prank(guardian);
        vm.expectRevert(EconomyConfig.NothingToVeto.selector);
        cfg.veto(EconomyConfig.Param.C);
    }

    // ------------------------------------------------------------------ bounds (timelock)

    function test_coreBoundsNeverChange() public {
        vm.startPrank(admin);
        vm.expectRevert(EconomyConfig.CoreBounds.selector);
        cfg.setBounds(EconomyConfig.Param.C, 10_000, 30_000);
        vm.expectRevert(EconomyConfig.CoreBounds.selector);
        cfg.setBounds(EconomyConfig.Param.F, 1, 9_000);
        vm.expectRevert(EconomyConfig.BadBounds.selector);
        cfg.setBounds(EconomyConfig.Param.TAU_SCALE, 9_000, 8_000);
        cfg.setBounds(EconomyConfig.Param.TAU_SCALE, 11_000, 14_000); // current value clamps up
        vm.stopPrank();
        assertEq(cfg.param(EconomyConfig.Param.TAU_SCALE), 11_000);
        vm.prank(admin);
        cfg.setBounds(EconomyConfig.Param.TAU_SCALE, 5_000, 10_000); // and clamps down
        assertEq(cfg.param(EconomyConfig.Param.TAU_SCALE), 10_000);
        vm.prank(mayor);
        vm.expectRevert();
        cfg.setBounds(EconomyConfig.Param.TAU_SCALE, 1, 100_000);
    }

    function test_vetoAfterBoundsChangeStaysInBounds() public {
        _live();
        _one(EconomyConfig.Param.TAU_SCALE, 9_500);
        vm.prank(admin);
        cfg.setBounds(EconomyConfig.Param.TAU_SCALE, 10_000, 15_000);
        vm.prank(guardian);
        cfg.freezeAI(true);
        vm.prank(guardian);
        vm.expectRevert(EconomyConfig.NothingToVeto.selector);
        cfg.veto(EconomyConfig.Param.TAU_SCALE);
        assertEq(cfg.param(EconomyConfig.Param.TAU_SCALE), 10_000);
    }

    // ------------------------------------------------------------------ order weights

    function test_orderWeights() public {
        uint16[] memory items = new uint16[](1);
        uint32[] memory ws = new uint32[](1);
        items[0] = 12;
        ws[0] = 11_000;
        assertEq(cfg.orderWeight(12), 10_000, "default");
        vm.prank(mayor);
        cfg.proposeOrderWeights(items, ws, bytes32(0));
        assertEq(cfg.orderWeight(12), 10_000, "shadow: unchanged");
        _live();
        vm.prank(mayor);
        cfg.proposeOrderWeights(items, ws, bytes32(0));
        assertEq(cfg.orderWeight(12), 11_000);
        vm.prank(mayor);
        vm.expectRevert();
        cfg.proposeOrderWeights(items, ws, bytes32(0)); // same epoch
        vm.warp(block.timestamp + 1 days);
        ws[0] = 20_000;
        vm.prank(mayor);
        vm.expectRevert(); // > 10% step
        cfg.proposeOrderWeights(items, ws, bytes32(0));
        vm.prank(mayor);
        vm.expectRevert(EconomyConfig.LengthMismatch.selector);
        cfg.proposeOrderWeights(items, new uint32[](0), bytes32(0));
    }

    // ------------------------------------------------------------------ events

    function test_eventCatalogValidation() public {
        vm.startPrank(admin);
        EconomyConfig.EventDef memory e = _event();
        e.growthBps[0] = 4_000;
        vm.expectRevert(EconomyConfig.BadEvent.selector);
        cfg.addEvent(e);
        e = _event();
        e.foodBps = 14_300; // would let food restore ≥ its own energy
        vm.expectRevert(EconomyConfig.BadEvent.selector);
        cfg.addEvent(e);
        e = _event();
        e.boostItems[0] = ORE; // boost item without a boost
        vm.expectRevert(EconomyConfig.BadEvent.selector);
        cfg.addEvent(e);
        e = _event();
        e.boostItems[0] = 77; // unknown item
        e.boostBps[0] = 12_000;
        vm.expectRevert(EconomyConfig.BadEvent.selector);
        cfg.addEvent(e);
        e = _event();
        e.orderItems[0] = 77;
        vm.expectRevert(EconomyConfig.BadEvent.selector);
        cfg.addEvent(e);
        e = _event();
        e.ticketItem = ORE; // an off-by-one id would mint tradable ore as "tickets"
        vm.expectRevert(EconomyConfig.BadEvent.selector);
        cfg.addEvent(e);
        e = _event();
        e.shopDecor = TICKET;
        vm.expectRevert(EconomyConfig.BadEvent.selector);
        cfg.addEvent(e);
        e = _event();
        e.shopPrice = 59; // the decor is 60E: one ticket is 1E of work, so it can't sell for less
        vm.expectRevert(EconomyConfig.BadEvent.selector);
        cfg.addEvent(e);
        e = _event();
        e.shopPrice = 0;
        vm.expectRevert(EconomyConfig.BadEvent.selector);
        cfg.addEvent(e);
        assertEq(cfg.addEvent(_event()), 1);
        vm.expectRevert(EconomyConfig.BadEvent.selector);
        cfg.addEvent(_event()); // one ticket per event
        e = _event();
        e.ticketItem = TICKET_2;
        assertEq(cfg.addEvent(e), 2);
        vm.stopPrank();
        assertEq(cfg.eventCount(), 2);
        assertEq(cfg.eventDef(1).growthBps[0], 8_000);
        vm.expectRevert(EconomyConfig.UnknownEvent.selector);
        cfg.eventDef(3);
    }

    function test_oneEventAtATime() public {
        vm.prank(admin);
        cfg.addEvent(_event());
        uint40 start = uint40(block.timestamp + 1 hours);
        vm.prank(mayor);
        cfg.scheduleEvent(1, start, keccak256("rainy"));
        (uint16 id,) = cfg.activeEvent();
        assertEq(id, 0, "not started yet");
        vm.prank(mayor);
        vm.expectRevert(EconomyConfig.EventBusy.selector);
        cfg.scheduleEvent(1, start + 1 days, bytes32(0));

        vm.warp(start);
        EconomyConfig.EventDef memory def;
        (id, def) = cfg.activeEvent();
        assertEq(id, 1);
        assertEq(def.yieldBps[1], 9_000);
        vm.warp(start + 7 days);
        (id,) = cfg.activeEvent();
        assertEq(id, 0, "ends automatically");
        vm.prank(mayor);
        cfg.scheduleEvent(1, uint40(block.timestamp), bytes32(0));
    }

    function test_eventSchedulingRules() public {
        vm.prank(admin);
        cfg.addEvent(_event());
        vm.startPrank(mayor);
        vm.expectRevert(EconomyConfig.UnknownEvent.selector);
        cfg.scheduleEvent(2, uint40(block.timestamp), bytes32(0));
        vm.expectRevert(EconomyConfig.BadEvent.selector);
        cfg.scheduleEvent(1, uint40(block.timestamp - 1), bytes32(0));
        vm.expectRevert(EconomyConfig.BadEvent.selector);
        cfg.scheduleEvent(1, uint40(block.timestamp + 15 days), bytes32(0));
        vm.stopPrank();
        vm.prank(guardian);
        cfg.freezeAI(true);
        vm.prank(mayor);
        vm.expectRevert(EconomyConfig.Frozen.selector);
        cfg.scheduleEvent(1, uint40(block.timestamp), bytes32(0));
        vm.prank(guardian);
        cfg.freezeAI(false);
        vm.prank(mayor);
        cfg.scheduleEvent(1, uint40(block.timestamp), bytes32(0));
        vm.prank(guardian);
        cfg.cancelEvent();
        (uint16 id,) = cfg.activeEvent();
        assertEq(id, 0);
        vm.prank(guardian);
        vm.expectRevert(EconomyConfig.UnknownEvent.selector);
        cfg.cancelEvent();
    }

    // ------------------------------------------------------------------ sink prices

    function test_sinkPricesFollowSinkScale() public {
        assertEq(cfg.listingFeeMilliMarks(), 8_000);
        assertEq(cfg.rerollFee(), 15_000);
        assertEq(cfg.repairFee(), 8_000);
        assertEq(cfg.decorFeeBps(), 3_000);
        assertEq(cfg.seedCost(1_000), 1_000);
        _live();
        _one(EconomyConfig.Param.SINK_SCALE, 11_000);
        assertEq(cfg.listingFeeMilliMarks(), 8_800);
        assertEq(cfg.rerollFee(), 16_500);
        assertEq(cfg.seedCost(2_000), 2_200);
    }

    // ------------------------------------------------------------------ adversarial Mayor

    /// A hostile or broken AI pushing random values every epoch can never leave the fences.
    function testFuzz_adversarialMayorStaysInFences(uint32[40] memory raw, uint8[40] memory which) public {
        _live();
        for (uint256 i; i < raw.length; ++i) {
            EconomyConfig.Param p = EconomyConfig.Param(which[i] % 8);
            EconomyConfig.Bounded memory before = cfg.bounded(p);
            EconomyConfig.Param[] memory ps = new EconomyConfig.Param[](1);
            uint32[] memory vs = new uint32[](1);
            ps[0] = p;
            vs[0] = raw[i];
            vm.prank(mayor);
            try cfg.propose(ps, vs, bytes32(0)) {} catch {}
            EconomyConfig.Bounded memory b = cfg.bounded(p);
            assertGe(b.value, b.min);
            assertLe(b.value, b.max);
            if (p != EconomyConfig.Param.MEDIAN_RANK) {
                uint256 diff = b.value >= before.value ? b.value - before.value : before.value - b.value;
                assertLe(diff * 10_000, uint256(before.value) * 1_000);
            }
            vm.warp(block.timestamp + 1 days);
        }
        assertGe(cfg.param(EconomyConfig.Param.C), 20_000);
        assertLe(cfg.param(EconomyConfig.Param.C), 25_000);
        assertGe(cfg.param(EconomyConfig.Param.F), 2_000);
        assertLe(cfg.param(EconomyConfig.Param.F), 4_000);
    }
}
