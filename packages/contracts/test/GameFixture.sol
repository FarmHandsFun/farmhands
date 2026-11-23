// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {DeployBase} from "../script/DeployBase.sol";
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
import {Drops} from "../src/Drops.sol";
import {ProjectBoard} from "../src/ProjectBoard.sol";
import {QuestBook} from "../src/QuestBook.sol";
import {QuestBoard} from "../src/QuestBoard.sol";
import {RandomnessRouter, IVRFV2PlusWrapper} from "../src/RandomnessRouter.sol";
import {MockAgentID, MockWrapper} from "./mocks/Mocks.sol";

/// @dev The production deployment (script/DeployBase.sol) with a mock Agent ID and VRF wrapper. After it runs,
///      `admin` is the real 48h TimelockController and `owner` keeps only GUARDIAN and CATALOG roles.
abstract contract GameFixture is Test, DeployBase {
    // item ids (items.json); BREAD, FLOUR, PLANK, copper tools, REPAIR_KIT, GOLDEN_* and RECIPE_SCROLL come from DeployBase
    uint16 internal constant MARKS = 1;
    uint16 internal constant WHEAT = 2;
    uint16 internal constant CARROT = 5;
    uint16 internal constant STONE = 8;
    uint16 internal constant WOOD = 14;
    uint16 internal constant CUT_STONE = 24;
    uint16 internal constant COPPER_INGOT = 26;
    uint16 internal constant IRON_HOE = 39;
    // recipe ids (recipes.json)
    uint16 internal constant R_FLOUR = 1;
    uint16 internal constant R_CUT_STONE = 5;
    uint16 internal constant R_PLANK = 10;
    uint16 internal constant R_NAILS = 14;
    uint16 internal constant R_BREAD = 30;

    uint8 internal constant FARMER = 1;
    uint8 internal constant MINER = 2;

    address internal owner = makeAddr("owner");
    address internal guardian = owner;
    address internal admin; // the timelock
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
    Drops internal drops;
    ProjectBoard internal projects;
    QuestBook internal questBook;
    QuestBoard internal quests;
    RandomnessRouter internal router;
    MockWrapper internal vrf;
    MockAgentID internal agentId;
    Deployed internal d;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        string memory json = vm.readFile(string.concat(vm.projectRoot(), "/../catalog/out/deploy-catalog.json"));
        agentId = new MockAgentID();
        vrf = new MockWrapper();
        vm.startPrank(owner);
        d = _deploy(
            Params({
                owner: owner,
                mayor: mayor,
                agentId: agentId,
                vrfWrapper: IVRFV2PlusWrapper(address(vrf)),
                feeRecipient: owner,
                feeBps: 250,
                uri: "",
                eventLength: 7 days,
                minOrderValue: 1e12,
                timelockDelay: 48 hours
            }),
            json
        );
        vm.stopPrank();
        reg = d.reg;
        book = d.book;
        chars = d.chars;
        cfg = d.cfg;
        items = d.items;
        drops = d.drops;
        router = d.router;
        game = d.game;
        workshop = d.workshop;
        board = d.board;
        shop = d.shop;
        home = d.home;
        projects = d.projects;
        questBook = d.questBook;
        quests = d.quests;
        admin = address(d.timelock);

        // test-only powers, granted the way the timelock will grant ProjectBoard its roles later
        bytes32 minter = items.MINTER_ROLE();
        bytes32 projectRole = game.PROJECT_ROLE();
        vm.startPrank(admin);
        items.grantRole(minter, admin); // _give hands out items directly
        game.grantRole(projectRole, project);
        board.grantRole(projectRole, project);
        home.grantRole(projectRole, project);
        vm.stopPrank();

        agentId.set(alice, "alice");
        agentId.set(bob, "bob");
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
