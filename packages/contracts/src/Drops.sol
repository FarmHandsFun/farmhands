// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {CharacterRegistry} from "./CharacterRegistry.sol";
import {EconomyConfig} from "./EconomyConfig.sol";
import {RandomnessRouter} from "./RandomnessRouter.sol";
import {IGameItems} from "./interfaces/IGameItems.sol";
import {IItemRegistry} from "./interfaces/IItemRegistry.sol";

/// @title Drops
/// @notice Rare finds from gathering (ECONOMY §5, TECHSPEC §8). Every work batch that collects asks for one VRF
///         word; once Chainlink answers, anyone can `settle` and the drops are minted. Chances are snapshotted at
///         collect time (profession level, Guard drop scale, event), so settling later changes nothing.
/// @dev The player pays the exact VRF fee inside `work`; anything sent beyond it is refunded at once.
contract Drops is Initializable, AccessControlUpgradeable, UUPSUpgradeable, ReentrancyGuardTransient {
    bytes32 public constant COLLECTOR_ROLE = keccak256("COLLECTOR_ROLE"); // GameActions
    bytes32 public constant CATALOG_ROLE = keccak256("CATALOG_ROLE"); // append-only Recipe Scroll list

    uint256 public constant MAX_PENDING = 4; // unsettled batches per character
    uint256 public constant MAX_COLLECTS = 24; // one batch covers at most every work slot once
    uint256 public constant STALE_AFTER = 1 days; // VRF answers in minutes; a request unanswered this long never will
    uint256 public constant LEVEL_BONUS_BPS = 200; // chance × (1 + level / 50)

    CharacterRegistry public immutable characters;
    IGameItems public immutable gameItems;
    IItemRegistry public immutable itemRegistry;
    EconomyConfig public immutable config;
    uint16 public immutable anyScroll; // drop-table entry meaning "one Recipe Scroll, picked at random"
    uint16 public immutable firstRareBadge;

    struct Pending {
        uint256 requestId;
        RandomnessRouter router; // the router that took the request, in case it is replaced meanwhile
        uint8 profession;
        uint8 collects;
        uint32 rareBps; // level bonus × drop scale × event, applied to rare finds
        uint32 scrollBps; // drop scale only (scrolls get no level bonus)
        uint40 requestedAt;
    }

    RandomnessRouter public router;
    uint16[] private _scrolls;
    mapping(uint32 => Pending[MAX_PENDING]) private _pending;

    event RollQueued(uint32 indexed charId, uint256 requestId, uint8 collects);
    event RollSkipped(uint32 indexed charId, uint8 collects, uint8 reason); // 0 fee not sent, 1 queue full, 2 no router
    event DropFound(uint32 indexed charId, uint16 indexed item);
    event RouterChanged(address router);

    error RefundFailed();
    error NotAScroll(uint16 item);

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor(
        CharacterRegistry characters_,
        IGameItems gameItems_,
        IItemRegistry itemRegistry_,
        EconomyConfig config_,
        uint16 anyScroll_,
        uint16 firstRareBadge_
    ) {
        characters = characters_;
        gameItems = gameItems_;
        itemRegistry = itemRegistry_;
        config = config_;
        anyScroll = anyScroll_;
        firstRareBadge = firstRareBadge_;
        _disableInitializers();
    }

    function initialize(address admin, address catalogAdmin) external initializer {
        __AccessControl_init();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(CATALOG_ROLE, catalogAdmin);
    }

    /// @notice Called by GameActions after a work batch that collected `collects` slots. Settles whatever is
    ///         ready, then queues one VRF request for this batch if the fee was sent and a queue slot is free.
    function onCollect(uint32 id, address owner, uint8 profession, uint8 level, uint8 collects)
        external
        payable
        onlyRole(COLLECTOR_ROLE)
        nonReentrant
    {
        _settle(id, owner);
        uint256 fee = address(router) == address(0) ? type(uint256).max : router.quote();
        Pending[MAX_PENDING] storage q = _pending[id];
        uint256 free = MAX_PENDING;
        for (uint256 i; i < MAX_PENDING; ++i) {
            // an empty entry, or one the oracle never answered: lost requests must not block rare finds for good
            if (q[i].collects == 0 || (q[i].requestedAt + STALE_AFTER <= block.timestamp && q[i].router.wordOf(q[i].requestId) == 0)) {
                free = i;
                break;
            }
        }
        if (msg.value < fee || free == MAX_PENDING) {
            emit RollSkipped(id, collects, address(router) == address(0) ? 2 : msg.value < fee ? 0 : 1);
            fee = 0;
        } else {
            uint256 requestId = router.request{value: fee}();
            uint256 scale = config.param(EconomyConfig.Param.DROP_SCALE);
            (uint16 evId, EconomyConfig.EventDef memory ev) = config.activeEvent();
            uint256 eventBps = evId == 0 ? 10_000 : ev.dropBps[profession - 1];
            q[free] = Pending({
                requestId: requestId,
                router: router,
                profession: profession,
                collects: collects > MAX_COLLECTS ? uint8(MAX_COLLECTS) : collects,
                // forge-lint: disable-next-line(unsafe-typecast) ≤ 2 × 2 × 1.5 in bps
                rareBps: uint32((10_000 + LEVEL_BONUS_BPS * level) * scale / 10_000 * eventBps / 10_000),
                // forge-lint: disable-next-line(unsafe-typecast) ≤ 2.0 in bps
                scrollBps: uint32(scale),
                // forge-lint: disable-next-line(unsafe-typecast) uint40 seconds last until year 36812
                requestedAt: uint40(block.timestamp)
            });
            emit RollQueued(id, requestId, collects);
        }
        if (msg.value > fee) {
            (bool ok,) = owner.call{value: msg.value - fee}("");
            if (!ok) revert RefundFailed();
        }
    }

    /// @notice Mints the drops of every fulfilled batch. Anyone may call it (keepers, the web, the Keeper).
    function settle(uint32 id) external nonReentrant {
        _settle(id, characters.ownerOf(id));
    }

    function pending(uint32 id) external view returns (Pending[MAX_PENDING] memory) {
        return _pending[id];
    }

    // ------------------------------------------------------------------ timelock, catalog

    /// @notice A new router (e.g. a new VRF wrapper). Batches already queued settle from the router that took them.
    function setRouter(RandomnessRouter router_) external onlyRole(DEFAULT_ADMIN_ROLE) {
        router = router_;
        emit RouterChanged(address(router_));
    }

    function addScrolls(uint16[] calldata scrolls) external onlyRole(CATALOG_ROLE) {
        for (uint256 i; i < scrolls.length; ++i) {
            if (itemRegistry.item(scrolls[i]).class != IItemRegistry.ItemClass.SCROLL) revert NotAScroll(scrolls[i]);
            _scrolls.push(scrolls[i]);
        }
    }

    // ------------------------------------------------------------------ internals

    function _settle(uint32 id, address owner) private {
        Pending[MAX_PENDING] storage q = _pending[id];
        for (uint256 i; i < MAX_PENDING; ++i) {
            Pending memory p = q[i];
            if (p.collects == 0) continue;
            uint256 word = p.router.wordOf(p.requestId);
            if (word == 0) continue;
            delete q[i];
            _roll(id, owner, p, word);
        }
    }

    /// @dev One independent roll per collect and drop-table entry: rand(word, collect, entry) % 1e6 < chance.
    function _roll(uint32 id, address owner, Pending memory p, uint256 word) private {
        IItemRegistry.Drop[] memory table = itemRegistry.drops(p.profession);
        for (uint256 c; c < p.collects; ++c) {
            for (uint256 j; j < table.length; ++j) {
                bool scroll = table[j].item == anyScroll;
                uint256 chance = uint256(table[j].ppm) * (scroll ? p.scrollBps : p.rareBps) / 10_000;
                uint256 r = uint256(keccak256(abi.encode(word, c, j)));
                if (r % 1e6 >= chance) continue;
                uint16 item = table[j].item;
                if (scroll) {
                    if (_scrolls.length == 0) continue;
                    item = _scrolls[(r >> 128) % _scrolls.length];
                } else if (!characters.hasBadge(id, firstRareBadge)) {
                    characters.awardBadge(id, firstRareBadge);
                }
                gameItems.mint(owner, item, 1);
                emit DropFound(id, item);
            }
        }
    }

    function _authorizeUpgrade(address) internal override onlyRole(DEFAULT_ADMIN_ROLE) {}
}
