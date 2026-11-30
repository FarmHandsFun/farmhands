// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console} from "forge-std/Script.sol";
import {GameItems} from "../src/GameItems.sol";

interface IPausableModule {
    function pause(bool paused_) external;
    function paused() external view returns (bool);
}

/// @notice The guardian's switch over every player action: the seven game modules and new Market Row orders.
///         Cancel, withdraw, settle and the VRF callback never pause, so no funds or answered rolls get stuck.
abstract contract Pausing is Script {
    string[7] internal MODULES = ["GameActions", "Workshop", "Board", "Shop", "Homestead", "ProjectBoard", "QuestBoard"];

    function _deployment() internal view returns (string memory) {
        return vm.readFile(string.concat(vm.projectRoot(), "/deployments/", vm.envString("DEPLOY_ENV"), ".json"));
    }

    function _setPaused(string memory json, bool paused_) internal {
        address[7] memory modules;
        for (uint256 i; i < 7; ++i) {
            modules[i] = vm.parseJsonAddress(json, string.concat(".", MODULES[i]));
        }
        _setPaused(modules, GameItems(vm.parseJsonAddress(json, ".GameItems")), paused_);
    }

    /// @dev Skips what is already in the wanted state (OZ pause reverts when called twice), so a rerun is harmless.
    function _setPaused(address[7] memory modules, GameItems items, bool paused_) internal {
        for (uint256 i; i < 7; ++i) {
            if (IPausableModule(modules[i]).paused() != paused_) IPausableModule(modules[i]).pause(paused_);
        }
        if (items.newOrdersPaused() != paused_) items.pauseNewOrders(paused_);
    }
}

/// @notice Pause or resume the whole game for deployments/<DEPLOY_ENV>.json, as the guardian (the owner EOA).
///
///   DEPLOY_ENV=staging PAUSED=true forge script script/SetPaused.s.sol --rpc-url bsc --account <owner> --sender <its address> --broadcast
contract SetPaused is Pausing {
    function run() external {
        string memory json = _deployment();
        bool paused_ = vm.envBool("PAUSED");
        vm.startBroadcast();
        _setPaused(json, paused_);
        vm.stopBroadcast();
        console.log(paused_ ? "game paused" : "game running");
    }
}
