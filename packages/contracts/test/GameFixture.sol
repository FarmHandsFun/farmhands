// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {ItemRegistry} from "../src/ItemRegistry.sol";
import {RecipeBook} from "../src/RecipeBook.sol";
import {CharacterRegistry} from "../src/CharacterRegistry.sol";
import {GameItems} from "../src/GameItems.sol";
import {EconomyConfig} from "../src/EconomyConfig.sol";
import {GameActions} from "../src/GameActions.sol";
import {Workshop} from "../src/Workshop.sol";
import {Board} from "../src/Board.sol";
import {Homestead} from "../src/Homestead.sol";
import {Shop} from "../src/Shop.sol";
import {IItemRegistry} from "../src/interfaces/IItemRegistry.sol";
import {IGameItems} from "../src/interfaces/IGameItems.sol";
import {MockAgentID} from "./mocks/Mocks.sol";

/// @dev The whole stack wired as in production: real catalog, real contracts, GameActions behind a UUPS proxy.
abstract contract GameFixture is Test {
    // item ids (items.json)
    uint16 internal constant MARKS = 1;
    uint16 internal constant WHEAT = 2;
    uint16 internal constant CARROT = 5;
    uint16 internal constant STONE = 8;
    uint16 internal constant WOOD = 14;
    uint16 internal constant FLOUR = 20;
    uint16 internal constant CUT_STONE = 24;
    uint16 internal constant COPPER_INGOT = 26;
    uint16 internal constant PLANK = 29;
    uint16 internal constant COPPER_HOE = 36;
    uint16 internal constant COPPER_PICKAXE = 37;
    uint16 internal constant COPPER_AXE = 38;
    uint16 internal constant IRON_HOE = 39;
    uint16 internal constant REPAIR_KIT = 48;
    uint16 internal constant BREAD = 49;
    uint16 internal constant GOLDEN_SEED = 69;
    uint16 internal constant GOLDEN_PUMPKIN = 75;
    // recipe ids (recipes.json)
    uint16 internal constant R_FLOUR = 1;
    uint16 internal constant R_CUT_STONE = 5;
    uint16 internal constant R_PLANK = 10;
    uint16 internal constant R_NAILS = 14;
    uint16 internal constant R_BREAD = 30;

    uint8 internal constant FARMER = 1;
    uint8 internal constant MINER = 2;

    address internal admin = makeAddr("timelock");
    address internal guardian = makeAddr("guardian");
    address internal mayor = makeAddr("mayor");
    address internal project = makeAddr("projectBoard");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    ItemRegistry internal reg;
    RecipeBook internal book;
    CharacterRegistry internal chars;
    GameItems internal items;
    EconomyConfig internal cfg;
    GameActions internal game;
    Workshop internal workshop;
    Board internal board;
    Homestead internal home;
    Shop internal shop;
    MockAgentID internal agentId;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        string memory json = vm.readFile(string.concat(vm.projectRoot(), "/../catalog/out/deploy-catalog.json"));
        (IItemRegistry.Item[] memory its, IItemRegistry.Details[] memory ds) =
            abi.decode(vm.parseJsonBytes(json, ".itemsAbi"), (IItemRegistry.Item[], IItemRegistry.Details[]));
        RecipeBook.Recipe[] memory rs = abi.decode(vm.parseJsonBytes(json, ".recipesAbi"), (RecipeBook.Recipe[]));
        (uint16[] memory poolItems, uint16[] memory poolW, uint8[] memory poolRank) = _pool(json);
        (Homestead.Upgrade[] memory work, Homestead.Upgrade[] memory pack) =
            abi.decode(vm.parseJsonBytes(json, ".upgradesAbi"), (Homestead.Upgrade[], Homestead.Upgrade[]));

        vm.startPrank(admin);
        reg = new ItemRegistry(admin, admin);
        reg.addItems(1, its, ds);
        book = new RecipeBook(admin, admin, reg);
        book.addRecipes(1, rs);
        agentId = new MockAgentID();
        chars = new CharacterRegistry(admin, agentId);
        cfg = new EconomyConfig(
            admin,
            guardian,
            mayor,
            reg,
            EconomyConfig.DeployConfig({
                marketRank: 5,
                minOrderValue: 1e12,
                eventLength: 7 days,
                listingFeeBase: 8_000,
                rerollFeeBase: 15_000,
                repairFeeBase: 8_000,
                decorFeeBpsBase: 3_000
            }),
            EconomyConfig.InitialParams({
                c: 20_000, f: 3_000, tauScale: 10_000, sinkScale: 10_000, dropScale: 10_000, waterPower: 1_000, questCap: 2_500
            })
        );
        items = new GameItems(admin, guardian, chars, reg, cfg, admin, 250, "");

        GameActions impl = new GameActions(
            GameActions.Deploy({
                characters: chars,
                gameItems: IGameItems(address(items)),
                itemRegistry: reg,
                config: cfg,
                goldenSeed: GOLDEN_SEED,
                goldenPumpkin: GOLDEN_PUMPKIN,
                repairKit: REPAIR_KIT,
                starterFood: BREAD,
                starterFoodQty: 3,
                starterMilliMarks: 50_000,
                starterTools: [COPPER_HOE, COPPER_PICKAXE, COPPER_AXE]
            })
        );
        game = GameActions(
            address(new ERC1967Proxy(address(impl), abi.encodeCall(GameActions.initialize, (admin, guardian))))
        );
        Workshop wimpl = new Workshop(chars, IGameItems(address(items)), reg, book, cfg, game, [FLOUR, PLANK]);
        workshop = Workshop(
            address(new ERC1967Proxy(address(wimpl), abi.encodeCall(Workshop.initialize, (admin, guardian))))
        );
        game.grantRole(game.MODULE_ROLE(), address(workshop));
        chars.grantRole(chars.WRITER_ROLE(), address(workshop));
        items.grantRole(items.MINTER_ROLE(), address(workshop));
        Board bimpl = new Board(chars, IGameItems(address(items)), reg, cfg, game, [WHEAT, STONE, WOOD]);
        board = Board(
            address(new ERC1967Proxy(address(bimpl), abi.encodeCall(Board.initialize, (admin, guardian, admin))))
        );
        board.addPoolItems(poolItems, poolW, poolRank);
        Shop simpl = new Shop(chars, IGameItems(address(items)), reg, cfg);
        shop = Shop(address(new ERC1967Proxy(address(simpl), abi.encodeCall(Shop.initialize, (admin, guardian, admin)))));
        shop.addPimStock(_u16(vm.parseJsonUintArray(json, ".pimStock")));
        items.grantRole(items.MINTER_ROLE(), address(shop));
        board.grantRole(board.PROJECT_ROLE(), project);
        chars.grantRole(chars.WRITER_ROLE(), address(board));
        items.grantRole(items.MINTER_ROLE(), address(board));

        Homestead himpl = new Homestead(chars, IGameItems(address(items)), reg, cfg, game);
        home = Homestead(
            address(new ERC1967Proxy(address(himpl), abi.encodeCall(Homestead.initialize, (admin, guardian, work, pack))))
        );
        home.grantRole(home.PROJECT_ROLE(), project);
        game.grantRole(game.MODULE_ROLE(), address(home));
        chars.grantRole(chars.WRITER_ROLE(), address(home));
        items.grantRole(items.MINTER_ROLE(), address(home));
        chars.grantRole(chars.REGISTRAR_ROLE(), address(game));
        chars.grantRole(chars.WRITER_ROLE(), address(game));
        items.grantRole(items.MINTER_ROLE(), address(game));
        items.grantRole(items.MINTER_ROLE(), admin); // tests hand out items directly
        game.grantRole(game.PROJECT_ROLE(), project);
        vm.stopPrank();

        agentId.set(alice, "alice");
        agentId.set(bob, "bob");
    }

    function _pool(string memory json) internal pure returns (uint16[] memory it, uint16[] memory w, uint8[] memory r) {
        (uint16[] memory a, uint16[] memory b, uint8[] memory c) =
            abi.decode(vm.parseJsonBytes(json, ".poolAbi"), (uint16[], uint16[], uint8[]));
        return (a, b, c);
    }

    function _u16(uint256[] memory xs) internal pure returns (uint16[] memory out) {
        out = new uint16[](xs.length);
        for (uint256 i; i < xs.length; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast) item ids
            out[i] = uint16(xs[i]);
        }
    }

    function _claim(address who, uint8 prof) internal returns (uint32 id) {
        vm.prank(who);
        id = game.claim(prof);
    }

    function _give(address who, uint16 id, uint256 qty) internal {
        vm.prank(admin);
        items.mint(who, id, qty);
    }

    function _op(uint8 slot, uint8 action, uint16 item) internal pure returns (GameActions.WorkOp[] memory ops) {
        ops = new GameActions.WorkOp[](1);
        ops[0] = GameActions.WorkOp(slot, action, item);
    }

    /// @dev Starts `item` in the first `n` slots.
    function _startAll(address who, uint8 n, uint16 item) internal {
        GameActions.WorkOp[] memory ops = new GameActions.WorkOp[](n);
        for (uint8 i; i < n; ++i) {
            ops[i] = GameActions.WorkOp(i, 2, item);
        }
        vm.prank(who);
        game.work(ops);
    }

    function _collectAll(address who, uint8 n) internal {
        GameActions.WorkOp[] memory ops = new GameActions.WorkOp[](n);
        for (uint8 i; i < n; ++i) {
            ops[i] = GameActions.WorkOp(i, 1, 0);
        }
        vm.prank(who);
        game.work(ops);
    }
}
