// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {CommonBase} from "forge-std/Base.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {ItemRegistry} from "../src/ItemRegistry.sol";
import {RecipeBook} from "../src/RecipeBook.sol";
import {CharacterRegistry} from "../src/CharacterRegistry.sol";
import {EconomyConfig} from "../src/EconomyConfig.sol";
import {GameItems} from "../src/GameItems.sol";
import {GameActions, IDrops} from "../src/GameActions.sol";
import {Workshop, IProjects} from "../src/Workshop.sol";
import {ProjectBoard, IBoardSilver, IHomesteadGold} from "../src/ProjectBoard.sol";
import {QuestBook} from "../src/QuestBook.sol";
import {QuestBoard, IQuestSources} from "../src/QuestBoard.sol";
import {Board} from "../src/Board.sol";
import {Shop} from "../src/Shop.sol";
import {Homestead} from "../src/Homestead.sol";
import {Drops} from "../src/Drops.sol";
import {RandomnessRouter, IVRFV2PlusWrapper} from "../src/RandomnessRouter.sol";
import {IAgentID} from "../src/interfaces/IAgentID.sol";
import {IGameItems} from "../src/interfaces/IGameItems.sol";
import {IItemRegistry} from "../src/interfaces/IItemRegistry.sol";

/// @notice The whole deployment, shared by script/Deploy.s.sol and the test fixture, so every test runs on the
///         exact wiring that ships. Runs as `owner` (broadcast or prank) and ends with the owner holding only
///         GUARDIAN (pause/freeze) and the catalog roles that cannot create value (new items, recipes, Pim stock).
///         Everything else, including any content that pays rewards, belongs to the 48h timelock.
abstract contract DeployBase is CommonBase {
    // item and badge ids from packages/catalog (checked against deploy-catalog.json in the tests)
    uint16 internal constant BREAD = 49;
    uint16 internal constant REPAIR_KIT = 48;
    uint16 internal constant GOLDEN_SEED = 69;
    uint16 internal constant GOLDEN_PUMPKIN = 75;
    uint16 internal constant RECIPE_SCROLL = 80;
    uint16 internal constant FIRST_RARE_BADGE = 9;
    uint16 internal constant FLOUR = 20;
    uint16 internal constant PLANK = 29;
    uint16 internal constant COPPER_HOE = 36;
    uint16 internal constant COPPER_PICKAXE = 37;
    uint16 internal constant COPPER_AXE = 38;

    struct Params {
        address owner; // dev EOA: deploys, then keeps GUARDIAN + CATALOG only
        address mayor; // Mayor operator: ECONOMY_ROLE
        IAgentID agentId;
        IVRFV2PlusWrapper vrfWrapper;
        address feeRecipient;
        uint16 feeBps;
        string uri;
        uint32 eventLength; // 7 days in production, shorter on staging
        uint256 minOrderValue;
        uint256 timelockDelay; // 48h
    }

    struct Deployed {
        TimelockController timelock;
        ItemRegistry reg;
        RecipeBook book;
        CharacterRegistry chars;
        EconomyConfig cfg;
        GameItems items;
        Drops drops;
        RandomnessRouter router;
        GameActions game;
        Workshop workshop;
        Board board;
        Shop shop;
        Homestead home;
        ProjectBoard projects;
        QuestBook questBook;
        QuestBoard quests;
    }

    function _deploy(Params memory p, string memory json) internal returns (Deployed memory d) {
        _core(d, p, json);
        IGameItems gi = IGameItems(address(d.items));
        _drops(d, p, gi, json);
        _modules(d, p, gi, json);
        _quests(d, p, gi, json);
        _wire(d);
        _handOver(d, p.owner);
    }

    function _core(Deployed memory d, Params memory p, string memory json) private {
        address[] memory owner = new address[](1);
        owner[0] = p.owner;
        d.timelock = new TimelockController(p.timelockDelay, owner, owner, address(0));

        _catalog(d, p, json);
        d.chars = new CharacterRegistry(p.owner, p.agentId);
        d.cfg = new EconomyConfig(
            p.owner,
            p.owner,
            p.mayor,
            d.reg,
            EconomyConfig.DeployConfig({
                marketRank: 5,
                minOrderValue: p.minOrderValue,
                eventLength: p.eventLength,
                listingFeeBase: 8_000,
                rerollFeeBase: 15_000,
                repairFeeBase: 8_000,
                decorFeeBpsBase: 3_000
            }),
            EconomyConfig.InitialParams({
                c: 20_000, f: 3_000, tauScale: 10_000, sinkScale: 10_000, dropScale: 10_000, waterPower: 1_000, questCap: 2_500
            })
        );
        EconomyConfig.EventDef[] memory events = abi.decode(vm.parseJsonBytes(json, ".eventsAbi"), (EconomyConfig.EventDef[]));
        for (uint256 i; i < events.length; ++i) {
            d.cfg.addEvent(events[i]);
        }
        d.items = new GameItems(p.owner, p.owner, d.chars, d.reg, d.cfg, p.feeRecipient, p.feeBps, p.uri);
    }

    function _drops(Deployed memory d, Params memory p, IGameItems gi, string memory json) private {

        d.drops = Drops(_proxy(
            address(new Drops(d.chars, gi, d.reg, d.cfg, RECIPE_SCROLL, FIRST_RARE_BADGE)),
            abi.encodeCall(Drops.initialize, (p.owner, p.owner))
        ));
        d.router = new RandomnessRouter(p.vrfWrapper, address(d.drops));
        d.drops.setRouter(d.router);
        d.drops.addScrolls(_u16(vm.parseJsonUintArray(json, ".scrollItems")));
    }

    function _modules(Deployed memory d, Params memory p, IGameItems gi, string memory json) private {
        d.game = GameActions(_proxy(
            address(new GameActions(GameActions.Deploy({
                characters: d.chars,
                gameItems: gi,
                itemRegistry: d.reg,
                config: d.cfg,
                drops: IDrops(address(d.drops)),
                goldenSeed: GOLDEN_SEED,
                goldenPumpkin: GOLDEN_PUMPKIN,
                repairKit: REPAIR_KIT,
                starterFood: BREAD,
                starterFoodQty: 3,
                starterMilliMarks: 50_000,
                starterTools: [COPPER_HOE, COPPER_PICKAXE, COPPER_AXE]
            }))),
            abi.encodeCall(GameActions.initialize, (p.owner, p.owner))
        ));
        uint256[] memory first = vm.parseJsonUintArray(json, ".firstOrderItems");
        d.board = Board(_proxy(
            address(new Board(d.chars, gi, d.reg, d.cfg, d.game, [uint16(first[0]), uint16(first[1]), uint16(first[2])])),
            abi.encodeCall(Board.initialize, (p.owner, p.owner, p.owner))
        ));
        (uint16[] memory poolItems, uint16[] memory poolW, uint8[] memory poolRank) =
            abi.decode(vm.parseJsonBytes(json, ".poolAbi"), (uint16[], uint16[], uint8[]));
        d.board.addPoolItems(poolItems, poolW, poolRank);
        d.shop = Shop(_proxy(
            address(new Shop(d.chars, gi, d.reg, d.cfg)), abi.encodeCall(Shop.initialize, (p.owner, p.owner, p.owner))
        ));
        d.shop.addPimStock(_u16(vm.parseJsonUintArray(json, ".pimStock")));
        (Homestead.Upgrade[] memory work, Homestead.Upgrade[] memory pack) =
            abi.decode(vm.parseJsonBytes(json, ".upgradesAbi"), (Homestead.Upgrade[], Homestead.Upgrade[]));
        d.home = Homestead(_proxy(
            address(new Homestead(d.chars, gi, d.reg, d.cfg, d.game)),
            abi.encodeCall(Homestead.initialize, (p.owner, p.owner, work, pack))
        ));

        d.projects = ProjectBoard(_proxy(
            address(new ProjectBoard(
                d.chars, gi, d.reg, d.book, d.game, IBoardSilver(address(d.board)), IHomesteadGold(address(d.home))
            )),
            abi.encodeCall(ProjectBoard.initialize, (p.owner, p.owner, p.owner))
        ));
        _loadProjects(d.projects, json);
        d.workshop = Workshop(_proxy(
            address(new Workshop(d.chars, gi, d.reg, d.book, d.cfg, d.game, IProjects(address(d.projects)), [FLOUR, PLANK])),
            abi.encodeCall(Workshop.initialize, (p.owner, p.owner))
        ));
    }

    /// @dev ItemRegistry (+ drop tables) and RecipeBook, loaded from deploy-catalog.json.
    function _catalog(Deployed memory d, Params memory p, string memory json) private {
        d.reg = new ItemRegistry(p.owner, p.owner);
        (IItemRegistry.Item[] memory its, IItemRegistry.Details[] memory ds) =
            abi.decode(vm.parseJsonBytes(json, ".itemsAbi"), (IItemRegistry.Item[], IItemRegistry.Details[]));
        d.reg.addItems(1, its, ds);
        (uint8[] memory dProf, uint16[] memory dItem, uint32[] memory dPpm) =
            abi.decode(vm.parseJsonBytes(json, ".dropsAbi"), (uint8[], uint16[], uint32[]));
        for (uint256 i; i < dItem.length; ++i) {
            d.reg.addDrop(dProf[i], dItem[i], dPpm[i]);
        }
        d.book = new RecipeBook(p.owner, p.owner, d.reg);
        d.book.addRecipes(1, abi.decode(vm.parseJsonBytes(json, ".recipesAbi"), (RecipeBook.Recipe[])));
    }

    /// @dev QuestBook (content) and QuestBoard (progress), loaded with the catalog quests and fallback errands.
    function _quests(Deployed memory d, Params memory p, IGameItems gi, string memory json) private {
        d.questBook = QuestBook(_proxy(
            address(new QuestBook(d.reg, d.book)), abi.encodeCall(QuestBook.initialize, (p.owner, p.owner, p.mayor))
        ));
        (QuestBook.Quest[] memory qs, QuestBook.Step[] memory steps, uint8[] memory counts) =
            abi.decode(vm.parseJsonBytes(json, ".questsAbi"), (QuestBook.Quest[], QuestBook.Step[], uint8[]));
        uint256 next;
        for (uint256 i; i < qs.length; ++i) {
            QuestBook.Step[] memory mine = new QuestBook.Step[](counts[i]);
            for (uint256 k; k < mine.length; ++k) {
                mine[k] = steps[next++];
            }
            d.questBook.addCatalogQuest(qs[i], mine);
        }
        d.questBook.addFallbackErrands(_u16(vm.parseJsonUintArray(json, ".fallbackErrands")));
        IQuestSources[4] memory sources = [
            IQuestSources(address(d.game)), IQuestSources(address(d.workshop)), IQuestSources(address(d.board)),
            IQuestSources(address(d.projects))
        ];
        d.quests = QuestBoard(_proxy(
            address(new QuestBoard(d.chars, gi, d.reg, d.book, d.cfg, d.questBook, sources)),
            abi.encodeCall(QuestBoard.initialize, (p.owner, p.owner))
        ));
    }

    function _loadProjects(ProjectBoard pb, string memory json) private {
        (ProjectBoard.ProjectDef[] memory ps, ProjectBoard.BundleDef[] memory bs) =
            abi.decode(vm.parseJsonBytes(json, ".projectsAbi"), (ProjectBoard.ProjectDef[], ProjectBoard.BundleDef[]));
        for (uint256 i; i < ps.length; ++i) {
            ProjectBoard.BundleDef[] memory mine = new ProjectBoard.BundleDef[](ps[i].bundleCount);
            for (uint256 k; k < mine.length; ++k) {
                mine[k] = bs[ps[i].firstBundle + k];
            }
            pb.addProject(ps[i], mine);
        }
    }

    /// @dev Who may call whom (TECHSPEC §2).
    function _wire(Deployed memory d) private {
        d.chars.grantRole(d.chars.REGISTRAR_ROLE(), address(d.game));
        address[7] memory writers = [
            address(d.game), address(d.workshop), address(d.board), address(d.home), address(d.drops), address(d.projects),
            address(d.quests)
        ];
        for (uint256 i; i < writers.length; ++i) {
            d.chars.grantRole(d.chars.WRITER_ROLE(), writers[i]);
        }
        address[8] memory minters = [
            address(d.game), address(d.workshop), address(d.board), address(d.shop), address(d.home), address(d.drops),
            address(d.projects), address(d.quests)
        ];
        for (uint256 i; i < minters.length; ++i) {
            d.items.grantRole(d.items.MINTER_ROLE(), minters[i]);
        }
        d.game.grantRole(d.game.MODULE_ROLE(), address(d.workshop));
        d.game.grantRole(d.game.MODULE_ROLE(), address(d.home));
        d.drops.grantRole(d.drops.COLLECTOR_ROLE(), address(d.game));
        bytes32 projectRole = d.game.PROJECT_ROLE(); // same id in Board and Homestead
        d.game.grantRole(projectRole, address(d.projects));
        d.board.grantRole(projectRole, address(d.projects));
        d.home.grantRole(projectRole, address(d.projects));
    }

    /// @dev Every admin power moves to the timelock; the deployer keeps GUARDIAN and CATALOG roles only.
    function _handOver(Deployed memory d, address owner) private {
        address tl = address(d.timelock);
        IAccessControl[14] memory all = [
            IAccessControl(address(d.reg)), IAccessControl(address(d.book)), IAccessControl(address(d.chars)),
            IAccessControl(address(d.cfg)), IAccessControl(address(d.items)), IAccessControl(address(d.drops)),
            IAccessControl(address(d.game)), IAccessControl(address(d.workshop)), IAccessControl(address(d.board)),
            IAccessControl(address(d.shop)), IAccessControl(address(d.home)), IAccessControl(address(d.projects)),
            IAccessControl(address(d.questBook)), IAccessControl(address(d.quests))
        ];
        bytes32 bounds = d.cfg.BOUNDS_ADMIN_ROLE();
        d.cfg.grantRole(bounds, tl);
        d.cfg.renounceRole(bounds, owner);
        bytes32 fee = d.items.FEE_ADMIN_ROLE();
        d.items.grantRole(fee, tl);
        d.items.renounceRole(fee, owner);
        // content that pays out (quests, projects, order pool, scroll drops, events): only after a public 48h delay
        (IAccessControl[5] memory paying, bytes32[5] memory roles) = (
            [
                IAccessControl(address(d.questBook)), IAccessControl(address(d.projects)), IAccessControl(address(d.board)),
                IAccessControl(address(d.drops)), IAccessControl(address(d.cfg))
            ],
            [
                d.questBook.CATALOG_ROLE(), d.projects.CATALOG_ROLE(), d.board.CATALOG_ROLE(), d.drops.CATALOG_ROLE(),
                d.cfg.CATALOG_ADMIN_ROLE()
            ]
        );
        for (uint256 i; i < paying.length; ++i) {
            paying[i].grantRole(roles[i], tl);
            paying[i].renounceRole(roles[i], owner);
        }
        for (uint256 i; i < all.length; ++i) {
            all[i].grantRole(bytes32(0), tl);
            all[i].renounceRole(bytes32(0), owner);
        }
    }

    /// @dev deployments/<env>.json (local, staging, prod): every address plus the start block, read by the indexer,
    ///      CLI and web. Staging and prod share chain 56, so the file is named by DEPLOY_ENV, never by chain id.
    function _record(Deployed memory d) internal {
        // a dry run (no --broadcast) must never overwrite the real addresses; local anvil deploys always record
        if (block.chainid != 31337 && !vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)) return;
        string memory env = block.chainid == 31337 ? "local" : vm.envString("DEPLOY_ENV");
        bytes32 e = keccak256(bytes(env));
        require(e == keccak256("local") || e == keccak256("staging") || e == keccak256("prod"), "DEPLOY_ENV: staging or prod");
        string memory k = "deployment";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeUint(k, "startBlock", block.number);
        vm.serializeAddress(k, "Timelock", address(d.timelock));
        vm.serializeAddress(k, "ItemRegistry", address(d.reg));
        vm.serializeAddress(k, "RecipeBook", address(d.book));
        vm.serializeAddress(k, "CharacterRegistry", address(d.chars));
        vm.serializeAddress(k, "EconomyConfig", address(d.cfg));
        vm.serializeAddress(k, "GameItems", address(d.items));
        vm.serializeAddress(k, "Drops", address(d.drops));
        vm.serializeAddress(k, "RandomnessRouter", address(d.router));
        vm.serializeAddress(k, "GameActions", address(d.game));
        vm.serializeAddress(k, "Workshop", address(d.workshop));
        vm.serializeAddress(k, "Board", address(d.board));
        vm.serializeAddress(k, "Shop", address(d.shop));
        vm.serializeAddress(k, "Homestead", address(d.home));
        vm.serializeAddress(k, "ProjectBoard", address(d.projects));
        vm.serializeAddress(k, "QuestBook", address(d.questBook));
        string memory json = vm.serializeAddress(k, "QuestBoard", address(d.quests));
        string memory dir = string.concat(vm.projectRoot(), "/deployments");
        vm.createDir(dir, true); // a fresh checkout has no deployments/ yet (local.json is git-ignored)
        vm.writeJson(json, string.concat(dir, "/", env, ".json"));
    }

    function _proxy(address impl, bytes memory init) private returns (address) {
        return address(new ERC1967Proxy(impl, init));
    }

    function _u16(uint256[] memory xs) internal pure returns (uint16[] memory out) {
        out = new uint16[](xs.length);
        for (uint256 i; i < xs.length; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast) item ids from the catalog
            out[i] = uint16(xs[i]);
        }
    }
}
