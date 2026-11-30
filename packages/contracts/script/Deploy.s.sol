// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console} from "forge-std/Script.sol";
import {DeployBase} from "./DeployBase.sol";
import {Pausing} from "./SetPaused.s.sol";
import {IAgentID} from "../src/interfaces/IAgentID.sol";
import {IVRFV2PlusWrapper} from "../src/RandomnessRouter.sol";

/// @notice Deploys Farmhands to BNB Chain. The broadcaster is the owner EOA (use a keystore account, never a
///         raw key in env). Generate the catalog first: `node packages/catalog/generate.mts`.
///
///   forge script script/Deploy.s.sol --rpc-url bsc --account farmhands-deployer --sender <its address> --broadcast --verify
///   (--sender is required: without it msg.sender in run() is Forge's default sender, which would receive every role)
///
/// Env: MAYOR and DEPLOY_ENV (staging | prod, names deployments/<env>.json) required; optional FEE_RECIPIENT (owner), FEE_BPS (250), EVENT_LENGTH (7 days),
///      MIN_ORDER_VALUE (1e12 wei), TIMELOCK_DELAY (48h), AGENT_ID and VRF_WRAPPER (BNB Chain defaults), START_PAUSED (false).
contract Deploy is Pausing, DeployBase {
    function run() external returns (Deployed memory d) {
        string memory json = vm.readFile(string.concat(vm.projectRoot(), "/../catalog/out/deploy-catalog.json"));
        Params memory p = Params({
            owner: msg.sender,
            mayor: vm.envAddress("MAYOR"),
            agentId: IAgentID(vm.envOr("AGENT_ID", address(0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F))),
            vrfWrapper: IVRFV2PlusWrapper(vm.envOr("VRF_WRAPPER", address(0x471506e6ADED0b9811D05B8cAc8Db25eE839Ac94))),
            feeRecipient: vm.envOr("FEE_RECIPIENT", msg.sender),
            feeBps: uint16(vm.envOr("FEE_BPS", uint256(250))),
            eventLength: uint32(vm.envOr("EVENT_LENGTH", uint256(7 days))),
            minOrderValue: vm.envOr("MIN_ORDER_VALUE", uint256(1e12)),
            timelockDelay: vm.envOr("TIMELOCK_DELAY", uint256(48 hours))
        });
        vm.startBroadcast();
        d = _deploy(p, json);
        // prod opens later with Launch.s.sol: paused in the same broadcast, so nobody can play in between
        if (vm.envOr("START_PAUSED", false)) {
            address[7] memory modules = [
                address(d.game), address(d.workshop), address(d.board), address(d.shop), address(d.home),
                address(d.projects), address(d.quests)
            ];
            _setPaused(modules, d.items, true);
        }
        vm.stopBroadcast();

        _record(d);
        console.log("Timelock         ", address(d.timelock));
        console.log("ItemRegistry     ", address(d.reg));
        console.log("RecipeBook       ", address(d.book));
        console.log("CharacterRegistry", address(d.chars));
        console.log("EconomyConfig    ", address(d.cfg));
        console.log("GameItems        ", address(d.items));
        console.log("Drops            ", address(d.drops));
        console.log("RandomnessRouter ", address(d.router));
        console.log("GameActions      ", address(d.game));
        console.log("Workshop         ", address(d.workshop));
        console.log("Board            ", address(d.board));
        console.log("Shop             ", address(d.shop));
        console.log("Homestead        ", address(d.home));
    }
}
