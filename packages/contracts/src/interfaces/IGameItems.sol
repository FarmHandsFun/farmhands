// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice What game contracts (MINTER_ROLE) use from GameItems (TECHSPEC §6).
interface IGameItems {
    function mint(address to, uint16 id, uint256 amount) external;
    function burn(address from, uint16 id, uint256 amount) external;
    function burnBatch(address from, uint16[] calldata ids, uint256[] calldata amounts) external;
    function slotsUsed(address account) external view returns (uint256);
}
