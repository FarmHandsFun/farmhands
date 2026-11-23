// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ICharacterRegistry} from "../../src/interfaces/ICharacterRegistry.sol";
import {IMarketConfig} from "../../src/interfaces/IMarketConfig.sol";
import {IItemRegistry} from "../../src/interfaces/IItemRegistry.sol";
import {IVRFV2PlusWrapper} from "../../src/RandomnessRouter.sol";

contract MockCharacters is ICharacterRegistry {
    mapping(address => uint32) public charOf;
    mapping(uint32 => uint8) public farmRank;
    uint32 private _next = 1;

    function make(address owner, uint8 rank) external returns (uint32 id) {
        id = _next++;
        charOf[owner] = id;
        farmRank[id] = rank;
    }
}

contract MockMarketConfig is IMarketConfig {
    uint8 public marketRank = 5;
    uint256 public listingFeeMilliMarks = 8_000;
    uint256 public minOrderValue = 1e9;

    function set(uint8 rank, uint256 listing, uint256 minValue) external {
        marketRank = rank;
        listingFeeMilliMarks = listing;
        minOrderValue = minValue;
    }
}

import {IAgentID} from "../../src/interfaces/IAgentID.sol";

contract MockAgentID is IAgentID {
    mapping(address => string) private _handles;

    function set(address owner, string calldata handle) external {
        _handles[owner] = handle;
    }

    function balanceOf(address owner) external view returns (uint256) {
        return bytes(_handles[owner]).length == 0 ? 0 : 1;
    }

    function handleOf(address owner) external view returns (string memory) {
        return _handles[owner];
    }
}

/// @dev Holds an Agent ID but returns no handle, to prove registration refuses nameless characters.
contract NamelessAgentID is IAgentID {
    function balanceOf(address) external pure returns (uint256) {
        return 1;
    }

    function handleOf(address) external pure returns (string memory) {
        return "";
    }
}

/// @dev Minimal valid class data for test items: T0 needs a gather cycle, everything else stays 0.
function detailsFor(IItemRegistry.Item[] memory items) pure returns (IItemRegistry.Details[] memory d) {
    d = new IItemRegistry.Details[](items.length);
    for (uint256 i; i < items.length; ++i) {
        if (items[i].class == IItemRegistry.ItemClass.T0) d[i].cycleSec = 3600;
    }
}

contract MockWrapper is IVRFV2PlusWrapper {
    uint256 public price = 1.6e13;
    uint256 public nextId = 1;
    bytes public lastExtraArgs;
    uint32 public lastGas;

    function calculateRequestPriceNative(uint32, uint32) external view returns (uint256) {
        return price;
    }

    function requestRandomWordsInNative(uint32 gas, uint16, uint32, bytes calldata extraArgs) external payable returns (uint256) {
        require(msg.value == price, "fee");
        lastExtraArgs = extraArgs;
        lastGas = gas;
        return nextId++;
    }
}
