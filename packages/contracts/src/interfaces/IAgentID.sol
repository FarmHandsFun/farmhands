// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice SPACE ID Agent ID on BNB Chain (0x60b9262456de011f7d15a54cdd8c48baaa8b022f). Soulbound ERC-721.
/// @dev Checked on mainnet: `handleOf` returns the name without ".ai" and "" for an address with no Agent ID.
interface IAgentID {
    function balanceOf(address owner) external view returns (uint256);
    function handleOf(address owner) external view returns (string memory);
}
