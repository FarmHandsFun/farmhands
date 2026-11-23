// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice Market parameters GameItems reads from EconomyConfig (TECHSPEC §11).
interface IMarketConfig {
    /// @notice Farm Rank required to place or fill orders (default 5).
    function marketRank() external view returns (uint8);
    /// @notice Marks burned per order placement, in milli-Marks (already × sink scale).
    function listingFeeMilliMarks() external view returns (uint256);
    /// @notice Smallest order notional, in wei.
    function minOrderValue() external view returns (uint256);
}
