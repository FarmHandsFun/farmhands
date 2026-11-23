// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice Character identity and permanent progress (TECHSPEC §5).
/// @dev Professions: 1 Farmer, 2 Miner, 3 Woodcutter (0 = none), matching IItemRegistry.Item.profession.
interface ICharacterRegistry {
    /// @return id 0 when the address has no character.
    function charOf(address owner) external view returns (uint32 id);
    function farmRank(uint32 id) external view returns (uint8);
}
