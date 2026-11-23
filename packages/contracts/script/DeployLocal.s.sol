// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script} from "forge-std/Script.sol";
import {DeployBase} from "./DeployBase.sol";
import {MockAgentID, MockWrapper} from "../test/mocks/Mocks.sol";
import {IVRFV2PlusWrapper} from "../src/RandomnessRouter.sol";

/// @notice Local anvil deployment for indexer, skill and web development: mock Agent ID (anvil accounts 1-4 hold
///         wren, juniper, hollis, mallow), a mock VRF wrapper and anvil #5 as the Mayor, then the real DeployBase.
///
///   anvil &
///   forge script script/DeployLocal.s.sol --rpc-url http://127.0.0.1:8545 --broadcast \
///     --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
contract DeployLocal is Script, DeployBase {
    function run() external returns (Deployed memory d) {
        string memory json = vm.readFile(string.concat(vm.projectRoot(), "/../catalog/out/deploy-catalog.json"));
        vm.startBroadcast();
        MockAgentID agentId = new MockAgentID();
        agentId.set(0x70997970C51812dc3A010C7d01b50e0d17dc79C8, "wren");
        agentId.set(0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC, "juniper");
        agentId.set(0x90F79bf6EB2c4f870365E785982E1f101E93b906, "hollis");
        agentId.set(0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65, "mallow");
        MockWrapper vrf = new MockWrapper();
        d = _deploy(
            Params({
                owner: msg.sender,
                mayor: 0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc, // anvil #5: the Mayor is never the owner
                agentId: agentId,
                vrfWrapper: IVRFV2PlusWrapper(address(vrf)),
                feeRecipient: msg.sender,
                feeBps: 250,
                uri: "http://127.0.0.1:42069/meta/{id}.json",
                eventLength: 1 days,
                minOrderValue: 1e12,
                timelockDelay: 60
            }),
            json
        );
        vm.stopBroadcast();
        _record(d);
    }
}
