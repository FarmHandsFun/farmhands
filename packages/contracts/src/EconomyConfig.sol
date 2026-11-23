// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IMarketConfig} from "./interfaces/IMarketConfig.sol";
import {IItemRegistry} from "./interfaces/IItemRegistry.sol";

/// @title EconomyConfig
/// @notice Every tunable economy number, and the fences the Economy Guard (Mayor) must stay inside
///         (TECHSPEC §11, ECONOMY §13). Immutable.
/// @dev The AI only *proposes*. A proposal is applied when the Guard is LIVE and not frozen, the value is
///      inside [min, max], moves at most ±10% from the current value (medianRank: ±3), and the parameter has
///      not changed yet this epoch. In SHADOW mode proposals are only recorded. Bounds of the price band
///      (c, f) and the no-arbitrage invariant are compile-time constants: nobody can change them.
contract EconomyConfig is AccessControl, IMarketConfig {
    bytes32 public constant ECONOMY_ROLE = keccak256("ECONOMY_ROLE"); // Mayor operator
    bytes32 public constant GUARDIAN_ROLE = keccak256("GUARDIAN_ROLE"); // owner EOA, emergency
    bytes32 public constant BOUNDS_ADMIN_ROLE = keccak256("BOUNDS_ADMIN_ROLE"); // timelock
    bytes32 public constant CATALOG_ADMIN_ROLE = keccak256("CATALOG_ADMIN_ROLE"); // event catalog, append-only

    // ------------------------------------------------------------------ immutable economics (bps = 1/10,000)
    uint32 public constant C_MIN = 20_000; // NPC shop ceiling c × E, c ∈ [2.0, 2.5]
    uint32 public constant C_MAX = 25_000;
    uint32 public constant F_MIN = 2_000; // NPC collector floor f × E, f ∈ [0.2, 0.4]
    uint32 public constant F_MAX = 4_000;
    uint32 public constant M_MIN = 6_000; // Notice Board multiplier clamp
    uint32 public constant M_MAX = 15_000;
    uint32 public constant B_MIN = 10_000; // per-order bonus
    uint32 public constant B_MAX = 12_000;
    uint32 public constant MAX_STEP_BPS = 1_000; // ±10% per epoch
    uint32 public constant MEDIAN_RANK_STEP = 3;
    uint32 public constant EPOCH = 1 days;
    uint32 public constant WEIGHT_MIN = 2_500; // NPC Director order weights, ×0.25 … ×4
    uint32 public constant WEIGHT_MAX = 40_000;
    uint32 public constant MAX_EVENT_LEAD = 14 days; // an event can't be parked far ahead to block the slot

    // Event effect fences: catalog events may speed up or slow down growth, yield and drops, and boost food,
    // but food never restores ≥ 1× the energy that made it (0.7 × foodBps < 1).
    uint16 public constant EFFECT_MIN_BPS = 5_000;
    uint16 public constant EFFECT_MAX_BPS = 15_000;
    uint16 public constant FOOD_MAX_BPS = 13_000;

    enum Param {
        C, // NPC ceiling multiplier
        F, // NPC floor multiplier
        TAU_SCALE, // scales every Notice Board target τ_i
        SINK_SCALE, // scales seeds, reroll, repair, listing and decor fees
        DROP_SCALE, // scales rare drop chances
        WATER_POWER, // Old Mill processing bonus for Flour and Plank
        MEDIAN_RANK, // valley median Farm Rank, posted daily for Fresh Ember catch-up
        QUEST_CAP // weekly quest Marks per character, as a share of the per-head Notice Board faucet
    }

    uint256 internal constant PARAM_COUNT = 8;

    struct Bounded {
        uint32 value;
        uint32 min;
        uint32 max;
        uint32 prev; // value before the last change, for veto
        uint32 lastEpoch; // 1 + epoch of the last change, 0 = never changed
    }

    enum GuardMode {
        SHADOW,
        LIVE
    }

    uint8 public constant MAX_PROFESSIONS = 6; // matches CharacterRegistry: events cover professions added later

    struct EventDef {
        uint16[MAX_PROFESSIONS] growthBps; // per profession (Farmer, Miner, Woodcutter, ...): cycle time multiplier
        uint16[MAX_PROFESSIONS] yieldBps; // per profession: gather yield multiplier
        uint16[MAX_PROFESSIONS] dropBps; // per profession: rare drop multiplier
        uint16 foodBps; // food restore multiplier
        uint16[2] boostItems; // per-item yield boosts (0 = unused)
        uint16[2] boostBps;
        uint16[3] orderItems; // items wanted by event orders (0 = any board item)
        uint16 ticketItem; // Festival Ticket id for this event
        uint16 shopDecor; // limited-edition decor sold for tickets
        uint32 shopPrice; // tickets per decor
    }

    struct ScheduledEvent {
        uint16 id; // 1-based index into the catalog, 0 = none
        uint40 startsAt;
        uint40 endsAt;
    }

    // ------------------------------------------------------------------ deploy-time configuration
    IItemRegistry public immutable items; // the event catalog is append-only, so its item ids are checked here
    uint8 public immutable override marketRank;
    uint256 public immutable override minOrderValue;
    uint32 public immutable eventLength; // 7 days in production, shorter on staging (PRD OP-5)
    uint256 public immutable listingFeeBase; // milli-Marks before sink scale
    uint256 public immutable rerollFeeBase;
    uint256 public immutable repairFeeBase;
    uint32 public immutable decorFeeBpsBase; // share of item E charged when placing decor

    // ------------------------------------------------------------------ state
    Bounded[PARAM_COUNT] private _params;
    mapping(uint16 => uint32) private _orderWeight; // 0 = default (10,000)
    mapping(uint16 => uint32) private _orderWeightEpoch; // 1 + epoch of the last change
    mapping(uint16 => bool) public ticketUsed; // one Festival Ticket item per event
    GuardMode public guardMode;
    bool public aiFrozen;
    EventDef[] private _events;
    ScheduledEvent public scheduled;

    // ------------------------------------------------------------------ events & errors
    event ParamProposed(Param indexed param, uint32 oldValue, uint32 newValue, bytes32 reasonHash, bool applied);
    event OrderWeightProposed(uint16 indexed item, uint32 oldWeight, uint32 newWeight, bytes32 reasonHash, bool applied);
    event ParamVetoed(Param indexed param, uint32 restoredValue);
    event BoundsChanged(Param indexed param, uint32 min, uint32 max);
    event GuardModeChanged(GuardMode mode);
    event AIFrozen(bool frozen);
    event EventAdded(uint16 indexed id);
    event EventScheduled(uint16 indexed id, uint40 startsAt, uint40 endsAt, bytes32 narrativeHash);
    event EventCancelled(uint16 indexed id);

    error OutOfBounds(Param param, uint32 value);
    error StepTooLarge(Param param, uint32 from, uint32 to);
    error AlreadyChangedThisEpoch(Param param);
    error WeightOutOfBounds(uint16 item, uint32 weight);
    error CoreBounds();
    error BadBounds();
    error LengthMismatch();
    error BadEvent();
    error UnknownEvent();
    error EventBusy();
    error NotFrozen();
    error Frozen();
    error NothingToVeto();

    struct InitialParams {
        uint32 c;
        uint32 f;
        uint32 tauScale;
        uint32 sinkScale;
        uint32 dropScale;
        uint32 waterPower;
        uint32 questCap;
    }

    struct DeployConfig {
        uint8 marketRank;
        uint256 minOrderValue;
        uint32 eventLength;
        uint256 listingFeeBase;
        uint256 rerollFeeBase;
        uint256 repairFeeBase;
        uint32 decorFeeBpsBase;
    }

    constructor(
        address admin,
        address guardian,
        address mayor,
        IItemRegistry items_,
        DeployConfig memory d,
        InitialParams memory p
    ) {
        // ECONOMY §6: c_min ≥ m_max × b_max + 0.2, so no route "buy from the NPC → deliver" can profit.
        assert(uint256(C_MIN) * 10_000 >= uint256(M_MAX) * B_MAX + 2_000 * 10_000);
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(BOUNDS_ADMIN_ROLE, admin);
        _grantRole(CATALOG_ADMIN_ROLE, admin);
        _grantRole(GUARDIAN_ROLE, guardian);
        _grantRole(ECONOMY_ROLE, mayor);

        items = items_;
        marketRank = d.marketRank;
        minOrderValue = d.minOrderValue;
        eventLength = d.eventLength;
        listingFeeBase = d.listingFeeBase;
        rerollFeeBase = d.rerollFeeBase;
        repairFeeBase = d.repairFeeBase;
        decorFeeBpsBase = d.decorFeeBpsBase;

        _init(Param.C, p.c, C_MIN, C_MAX);
        _init(Param.F, p.f, F_MIN, F_MAX);
        _init(Param.TAU_SCALE, p.tauScale, 5_000, 15_000);
        _init(Param.SINK_SCALE, p.sinkScale, 7_000, 20_000);
        _init(Param.DROP_SCALE, p.dropScale, 5_000, 20_000);
        _init(Param.WATER_POWER, p.waterPower, 500, 1_000);
        _init(Param.MEDIAN_RANK, 1, 1, 50);
        _init(Param.QUEST_CAP, p.questCap, 1_000, 2_500);
        guardMode = GuardMode.SHADOW;
    }

    // ================================================================== Mayor (ECONOMY_ROLE)

    /// @notice Batch of parameter proposals with one reason hash (full text is published off-chain).
    ///         SHADOW: recorded only. LIVE: each one is applied or the whole call reverts.
    function propose(Param[] calldata params, uint32[] calldata values, bytes32 reasonHash) external onlyRole(ECONOMY_ROLE) {
        if (params.length != values.length) revert LengthMismatch();
        bool live = guardMode == GuardMode.LIVE && !aiFrozen;
        uint32 epoch = _epoch();
        for (uint256 i; i < params.length; ++i) {
            Bounded storage b = _params[uint256(params[i])];
            uint32 old = b.value;
            if (live) {
                _checkProposal(params[i], b, values[i], epoch);
                b.prev = old;
                b.value = values[i];
                b.lastEpoch = epoch + 1;
            }
            emit ParamProposed(params[i], old, values[i], reasonHash, live);
        }
    }

    /// @notice NPC Director: Notice Board weights per item, ±10% per epoch within ×0.25 … ×4.
    function proposeOrderWeights(uint16[] calldata itemIds, uint32[] calldata weights, bytes32 reasonHash)
        external
        onlyRole(ECONOMY_ROLE)
    {
        if (itemIds.length != weights.length) revert LengthMismatch();
        bool live = guardMode == GuardMode.LIVE && !aiFrozen;
        uint32 epoch = _epoch();
        for (uint256 i; i < itemIds.length; ++i) {
            uint32 old = orderWeight(itemIds[i]);
            uint32 w = weights[i];
            if (live) {
                if (w < WEIGHT_MIN || w > WEIGHT_MAX) revert WeightOutOfBounds(itemIds[i], w);
                if (!_withinStep(old, w)) revert WeightOutOfBounds(itemIds[i], w);
                if (_orderWeightEpoch[itemIds[i]] == epoch + 1) revert WeightOutOfBounds(itemIds[i], w);
                _orderWeight[itemIds[i]] = w;
                _orderWeightEpoch[itemIds[i]] = epoch + 1;
            }
            emit OrderWeightProposed(itemIds[i], old, w, reasonHash, live);
        }
    }

    /// @notice Event Writer: schedule a catalog event. Only one event can be active or upcoming at a time,
    ///         and its length is fixed. Effects come from the catalog, never from the AI.
    function scheduleEvent(uint16 id, uint40 startsAt, bytes32 narrativeHash) external onlyRole(ECONOMY_ROLE) {
        if (aiFrozen) revert Frozen();
        if (id == 0 || id > _events.length) revert UnknownEvent();
        if (startsAt < block.timestamp || startsAt > block.timestamp + MAX_EVENT_LEAD) revert BadEvent();
        if (scheduled.id != 0 && block.timestamp < scheduled.endsAt) revert EventBusy();
        uint40 endsAt = startsAt + eventLength;
        scheduled = ScheduledEvent(id, startsAt, endsAt);
        emit EventScheduled(id, startsAt, endsAt, narrativeHash);
    }

    // ================================================================== Guardian (owner EOA, instant)

    function setGuardMode(GuardMode mode) external onlyRole(GUARDIAN_ROLE) {
        guardMode = mode;
        emit GuardModeChanged(mode);
    }

    function freezeAI(bool frozen) external onlyRole(GUARDIAN_ROLE) {
        aiFrozen = frozen;
        emit AIFrozen(frozen);
    }

    /// @notice Restores the value from before the AI's last change. Only while the AI is frozen, so a veto
    ///         can't be immediately undone by the next proposal.
    function veto(Param p) external onlyRole(GUARDIAN_ROLE) {
        if (!aiFrozen) revert NotFrozen();
        Bounded storage b = _params[uint256(p)];
        if (b.lastEpoch == 0 || b.prev == b.value) revert NothingToVeto();
        b.value = b.prev;
        emit ParamVetoed(p, b.value);
    }

    function cancelEvent() external onlyRole(GUARDIAN_ROLE) {
        uint16 id = scheduled.id;
        if (id == 0) revert UnknownEvent();
        delete scheduled;
        emit EventCancelled(id);
    }

    // ================================================================== timelock

    /// @notice Bounds of non-core parameters can move through the 48h timelock. c and f never.
    function setBounds(Param p, uint32 min, uint32 max) external onlyRole(BOUNDS_ADMIN_ROLE) {
        if (p == Param.C || p == Param.F) revert CoreBounds();
        if (min == 0 || min > max) revert BadBounds();
        Bounded storage b = _params[uint256(p)];
        b.min = min;
        b.max = max;
        if (b.value < min) b.value = min;
        if (b.value > max) b.value = max;
        b.prev = b.value; // a later veto must not restore a value outside the new bounds
        emit BoundsChanged(p, min, max);
    }

    /// @notice Append-only event catalog (LORE §8).
    function addEvent(EventDef calldata e) external onlyRole(CATALOG_ADMIN_ROLE) returns (uint16 id) {
        for (uint256 i; i < MAX_PROFESSIONS; ++i) {
            if (!_effectOk(e.growthBps[i]) || !_effectOk(e.yieldBps[i]) || !_effectOk(e.dropBps[i])) revert BadEvent();
        }
        if (e.foodBps < 10_000 || e.foodBps > FOOD_MAX_BPS) revert BadEvent();
        for (uint256 i; i < 2; ++i) {
            if ((e.boostItems[i] == 0) != (e.boostBps[i] == 0)) revert BadEvent();
            if (e.boostItems[i] != 0 && (!_effectOk(e.boostBps[i]) || !items.exists(e.boostItems[i]))) revert BadEvent();
        }
        for (uint256 i; i < 3; ++i) {
            if (e.orderItems[i] != 0 && !items.exists(e.orderItems[i])) revert BadEvent();
        }
        if (e.shopPrice == 0 || ticketUsed[e.ticketItem]) revert BadEvent();
        if (!_isClass(e.ticketItem, IItemRegistry.ItemClass.TICKET) || !_isClass(e.shopDecor, IItemRegistry.ItemClass.DECOR)) {
            revert BadEvent();
        }
        // one ticket = 1E of event-order work, so limited decor never costs less than the work it embodies
        if (uint256(e.shopPrice) * 1000 < items.item(e.shopDecor).energyMilli) revert BadEvent();
        ticketUsed[e.ticketItem] = true;
        _events.push(e);
        // forge-lint: disable-next-line(unsafe-typecast) catalog never reaches 65,535 events
        id = uint16(_events.length);
        emit EventAdded(id);
    }

    // ================================================================== views

    function param(Param p) public view returns (uint32) {
        return _params[uint256(p)].value;
    }

    function bounded(Param p) external view returns (Bounded memory) {
        return _params[uint256(p)];
    }

    function orderWeight(uint16 item) public view returns (uint32) {
        uint32 w = _orderWeight[item];
        return w == 0 ? 10_000 : w;
    }

    function eventCount() external view returns (uint256) {
        return _events.length;
    }

    function eventDef(uint16 id) external view returns (EventDef memory) {
        if (id == 0 || id > _events.length) revert UnknownEvent();
        return _events[id - 1];
    }

    /// @return id 0 when no event is running right now.
    function activeEvent() external view returns (uint16 id, EventDef memory def) {
        ScheduledEvent memory s = scheduled;
        if (s.id == 0 || block.timestamp < s.startsAt || block.timestamp >= s.endsAt) return (0, def);
        return (s.id, _events[s.id - 1]);
    }

    /// @notice The running event's effects for one profession (1-6); all 10,000 (= no change) when none runs.
    function eventEffects(uint8 profession)
        external
        view
        returns (uint16 growthBps, uint16 yieldBps, uint16 foodBps, uint16[2] memory boostItems, uint16[2] memory boostBps)
    {
        ScheduledEvent memory s = scheduled;
        if (s.id == 0 || block.timestamp < s.startsAt || block.timestamp >= s.endsAt) {
            return (10_000, 10_000, 10_000, boostItems, boostBps);
        }
        EventDef storage e = _events[s.id - 1];
        return (e.growthBps[profession - 1], e.yieldBps[profession - 1], e.foodBps, e.boostItems, e.boostBps);
    }

    // sink prices in milli-Marks (or bps), already scaled by the Guard's sink scale
    function listingFeeMilliMarks() external view override returns (uint256) {
        return _scaled(listingFeeBase);
    }

    function rerollFee() external view returns (uint256) {
        return _scaled(rerollFeeBase);
    }

    function repairFee() external view returns (uint256) {
        return _scaled(repairFeeBase);
    }

    function seedCost(uint256 baseMilliMarks) external view returns (uint256) {
        return _scaled(baseMilliMarks);
    }

    function decorFeeBps() external view returns (uint256) {
        return _scaled(decorFeeBpsBase);
    }

    // ================================================================== internals

    function _init(Param p, uint32 value, uint32 min, uint32 max) private {
        if (value < min || value > max) revert OutOfBounds(p, value);
        _params[uint256(p)] = Bounded({value: value, min: min, max: max, prev: value, lastEpoch: 0});
    }

    function _checkProposal(Param p, Bounded storage b, uint32 value, uint32 epoch) private view {
        if (value < b.min || value > b.max) revert OutOfBounds(p, value);
        if (b.lastEpoch == epoch + 1) revert AlreadyChangedThisEpoch(p);
        bool ok = p == Param.MEDIAN_RANK
            ? (value >= b.value ? value - b.value : b.value - value) <= MEDIAN_RANK_STEP
            : _withinStep(b.value, value);
        if (!ok) revert StepTooLarge(p, b.value, value);
    }

    function _withinStep(uint32 from, uint32 to) private pure returns (bool) {
        uint256 diff = to >= from ? to - from : from - to;
        return diff * 10_000 <= uint256(from) * MAX_STEP_BPS;
    }

    function _isClass(uint16 id, IItemRegistry.ItemClass class) private view returns (bool) {
        return items.exists(id) && items.item(id).class == class;
    }

    function _effectOk(uint16 bps) private pure returns (bool) {
        return bps >= EFFECT_MIN_BPS && bps <= EFFECT_MAX_BPS;
    }

    function _scaled(uint256 base) private view returns (uint256) {
        return base * _params[uint256(Param.SINK_SCALE)].value / 10_000;
    }

    function _epoch() private view returns (uint32) {
        // forge-lint: disable-next-line(unsafe-typecast) day count fits uint32 for 11 million years
        return uint32(block.timestamp / EPOCH);
    }
}
