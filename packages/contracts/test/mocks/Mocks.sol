// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ICharacterRegistry} from "../../src/interfaces/ICharacterRegistry.sol";
import {IMarketConfig} from "../../src/interfaces/IMarketConfig.sol";

contract MockCharacters is ICharacterRegistry {
    mapping(address => uint32) public charOf;
    mapping(uint32 => uint8) public farmRank;
    uint32 private _next = 1;

    function make(address owner, uint8 rank) external returns (uint32 id) {
        id = _next++;
        charOf[owner] = id;
        farmRank[id] = rank;
    }

    function setRank(address owner, uint8 rank) external {
        farmRank[charOf[owner]] = rank;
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
