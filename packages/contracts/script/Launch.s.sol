// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {console} from "forge-std/Script.sol";
import {Pausing} from "./SetPaused.s.sol";
import {ProjectBoard} from "../src/ProjectBoard.sol";

/// @notice Opening day: resume every player action and start the Chapter clock, in one broadcast by the owner EOA.
///         Prod is deployed with START_PAUSED=true, so nobody can play before this runs.
///
///   DEPLOY_ENV=prod forge script script/Launch.s.sol --rpc-url bsc --account <owner> --sender <its address> --broadcast
contract Launch is Pausing {
    function run() external {
        string memory json = _deployment();
        ProjectBoard projects = ProjectBoard(vm.parseJsonAddress(json, ".ProjectBoard"));
        vm.startBroadcast();
        _setPaused(json, false);
        if (projects.chapterStart() == 0) projects.startChapters();
        vm.stopBroadcast();
        console.log("open; Chapter 1 started at", projects.chapterStart());
    }
}
