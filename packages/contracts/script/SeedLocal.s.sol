// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script} from "forge-std/Script.sol";
import {GameActions} from "../src/GameActions.sol";
import {Workshop} from "../src/Workshop.sol";
import {Board} from "../src/Board.sol";
import {ProjectBoard} from "../src/ProjectBoard.sol";
import {QuestBoard} from "../src/QuestBoard.sol";
import {RandomnessRouter} from "../src/RandomnessRouter.sol";

/// @notice Plays two local Keepers through a first session on anvil, for indexer and skill development.
///   phase 1: claim + plant;   then: cast rpc evm_increaseTime 130 && cast rpc evm_mine
///   phase 2: harvest (with the VRF fee), Tock's order, workshop, tutorial quests, a Grand Barn donation
///   forge script script/SeedLocal.s.sol --sig "run(uint8)" 1 --rpc-url http://127.0.0.1:8545 --broadcast
contract SeedLocal is Script {
    uint256 internal constant WREN = 0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d; // anvil #1
    uint256 internal constant JUNIPER = 0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a; // anvil #2

    function run(uint8 phase) external {
        string memory dep = vm.readFile(string.concat(vm.projectRoot(), "/deployments/31337.json"));
        GameActions game = GameActions(vm.parseJsonAddress(dep, ".GameActions"));
        Workshop workshop = Workshop(vm.parseJsonAddress(dep, ".Workshop"));
        Board board = Board(vm.parseJsonAddress(dep, ".Board"));
        ProjectBoard projects = ProjectBoard(vm.parseJsonAddress(dep, ".ProjectBoard"));
        QuestBoard quests = QuestBoard(vm.parseJsonAddress(dep, ".QuestBoard"));
        RandomnessRouter router = RandomnessRouter(vm.parseJsonAddress(dep, ".RandomnessRouter"));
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
}
