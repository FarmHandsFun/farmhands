// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script} from "forge-std/Script.sol";
import {GameActions} from "../src/GameActions.sol";
import {Workshop} from "../src/Workshop.sol";
import {Board} from "../src/Board.sol";
import {ProjectBoard} from "../src/ProjectBoard.sol";
import {QuestBoard} from "../src/QuestBoard.sol";
import {RandomnessRouter} from "../src/RandomnessRouter.sol";
import {CharacterRegistry} from "../src/CharacterRegistry.sol";
import {EconomyConfig} from "../src/EconomyConfig.sol";
import {GameItems} from "../src/GameItems.sol";
import {QuestBook} from "../src/QuestBook.sol";
import {Shop} from "../src/Shop.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";

/// @notice Plays two local Keepers through a first session on anvil, for indexer and skill development.
///   phase 1: claim + plant;   then: cast rpc evm_increaseTime 130 && cast rpc evm_mine
///   phase 2: harvest (with the VRF fee), Tock's order, workshop, tutorial quests, a Grand Barn donation
///   phase 3: the owner queues "give me WRITER" in the 60s local timelock;   then: wait 61s of chain time
///   phase 4: execute it, raise both Keepers to Rank 5, a shadow Decree, Harvest Moon Fair (starts in 60s);
///            then: cast rpc evm_increaseTime 65 && cast rpc evm_mine
///   phase 5: Market Row both ways, and an event order if one asks for Bread
///   forge script script/SeedLocal.s.sol --sig "run(uint8)" 1 --rpc-url http://127.0.0.1:8545 --broadcast
contract SeedLocal is Script {
    uint256 internal constant OWNER = 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80; // anvil #0
    uint256 internal constant MAYOR = 0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba; // anvil #5
    uint96 internal constant PRICE = 1e12;
    uint256 internal constant WREN = 0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d; // anvil #1
    uint256 internal constant JUNIPER = 0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a; // anvil #2

    function run(uint8 phase) external {
        string memory dep = vm.readFile(string.concat(vm.projectRoot(), "/deployments/local.json"));
        GameActions game = GameActions(vm.parseJsonAddress(dep, ".GameActions"));
        Workshop workshop = Workshop(vm.parseJsonAddress(dep, ".Workshop"));
        Board board = Board(vm.parseJsonAddress(dep, ".Board"));
        ProjectBoard projects = ProjectBoard(vm.parseJsonAddress(dep, ".ProjectBoard"));
        QuestBoard quests = QuestBoard(vm.parseJsonAddress(dep, ".QuestBoard"));
        RandomnessRouter router = RandomnessRouter(vm.parseJsonAddress(dep, ".RandomnessRouter"));
        if (phase >= 3) return _owner(phase, dep, board);
        uint256[2] memory keys = [WREN, JUNIPER];
        uint16[2] memory crop = [uint16(2), 8]; // wheat, stone
        uint16[2] memory recipe = [uint16(1), 5]; // flour, cut stone
        for (uint256 k; k < 2; ++k) {
            vm.startBroadcast(keys[k]);
            GameActions.WorkOp[] memory ops = new GameActions.WorkOp[](6);
            if (phase == 1) {
                game.claim(uint8(k == 0 ? 1 : 2));
                for (uint8 s; s < 6; ++s) ops[s] = GameActions.WorkOp(s, 2, crop[k]);
                game.work(ops);
            } else {
                for (uint8 s; s < 6; ++s) ops[s] = GameActions.WorkOp(s, 1, 0);
                game.work{value: router.quote()}(ops);
                board.deliver(0, crop[k], 2);
                workshop.craft(recipe[k], 1);
                game.eat(49, 1);
                for (uint16 q = 1; q <= 5; ++q) quests.submit(q);
                if (k == 1) projects.donate(24, 1); // juniper's cut stone to the Grand Barn foundation
            }
            vm.stopBroadcast();
        }
    }

    function _owner(uint8 phase, string memory dep, Board board) internal {
        CharacterRegistry chars = CharacterRegistry(vm.parseJsonAddress(dep, ".CharacterRegistry"));
        TimelockController tl = TimelockController(payable(vm.parseJsonAddress(dep, ".Timelock")));
        bytes memory grant = abi.encodeCall(chars.grantRole, (chars.WRITER_ROLE(), vm.addr(OWNER)));
        vm.startBroadcast(OWNER);
        if (phase == 3) {
            tl.schedule(address(chars), 0, grant, bytes32(0), bytes32("seed"), 60);
            vm.stopBroadcast();
            return;
        }
        if (phase == 5) {
            vm.stopBroadcast();
            return _market(dep, board);
        }
        tl.execute(address(chars), 0, grant, bytes32(0), bytes32("seed"));
        chars.addFarmXp(1, chars.rankThreshold(5));
        chars.addFarmXp(2, chars.rankThreshold(5));
        chars.learn(1, 4); // wren learns Dye (a quest recipe)
        board.pause(true); // the guardian's emergency switch, visible in /api/governance
        board.pause(false);
        vm.stopBroadcast();

        vm.startBroadcast(MAYOR);
        EconomyConfig cfg = EconomyConfig(vm.parseJsonAddress(dep, ".EconomyConfig"));
        QuestBook book = QuestBook(vm.parseJsonAddress(dep, ".QuestBook"));
        QuestBook.Quest memory q;
        (q.kind, q.factorBps, q.durationSec) = (3, 11_000, 48 hours);
        QuestBook.Step[] memory st = new QuestBook.Step[](1);
        st[0].kind = 2; // deliver 2 Bread
        st[0].ref = [uint16(49), 49, 49];
        st[0].qty = [uint32(2), 2, 2];
        uint16[] memory pool = new uint16[](1);
        pool[0] = book.createQuest(q, st);
        book.publishErrandPool(uint32(block.timestamp / 1 days), pool);
        EconomyConfig.Param[] memory ps = new EconomyConfig.Param[](1);
        uint32[] memory vs = new uint32[](1);
        (ps[0], vs[0]) = (EconomyConfig.Param.MEDIAN_RANK, 3);
        cfg.propose(ps, vs, keccak256("seed decree")); // SHADOW: recorded, not applied
        cfg.scheduleEvent(3, uint40(block.timestamp + 60), keccak256("harvest moon fair")); // a minute of slack: later txs land in later blocks
        vm.stopBroadcast();
    }

    function _market(string memory dep, Board board) internal {
        GameItems items = GameItems(vm.parseJsonAddress(dep, ".GameItems"));
        vm.startBroadcast(JUNIPER);
        items.placeLimit(8, false, PRICE, 1, false, 0, 0); // a stone ask
        vm.stopBroadcast();
        vm.startBroadcast(WREN);
        items.marketBuy{value: PRICE}(8, 1, PRICE);
        Shop(vm.parseJsonAddress(dep, ".Shop")).npcBuy(2, 1); // a wheat from the NPC shop: a Marks sink
        items.placeLimit(2, false, PRICE, 1, false, 0, 0); // a wheat ask
        _eventOrder(board, items, 1, WREN);
        vm.stopBroadcast();
        vm.startBroadcast(JUNIPER);
        items.marketBuy{value: PRICE}(2, 1, PRICE);
        _eventOrder(board, items, 2, JUNIPER);
        vm.stopBroadcast();
    }

    /// @dev Harvest Moon Fair asks for Bread, Berry Pie or Carrot Soup: deliver an event order if it wants Bread.
    function _eventOrder(Board board, GameItems items, uint32 id, uint256 key) internal {
        Board.Order[9] memory o = board.boardOf(id);
        for (uint8 s = 7; s < 9; ++s) {
            if (o[s].item == 49 && items.packOf(vm.addr(key), 49) >= o[s].qty) {
                board.deliver(s, 49, o[s].qty);
                return;
            }
        }
    }
}
