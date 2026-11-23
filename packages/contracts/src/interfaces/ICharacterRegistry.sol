// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice The subset of CharacterRegistry that GameItems needs (TECHSPEC §5).
interface ICharacterRegistry {
    /// @return id 0 when the address has no character.
    function charOf(address owner) external view returns (uint32 id);
    function farmRank(uint32 id) external view returns (uint8);
}
