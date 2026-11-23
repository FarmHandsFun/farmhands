// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IItemRegistry} from "./interfaces/IItemRegistry.sol";

/// @title ItemRegistry
/// @notice Append-only item catalog. Items can be added, never edited or removed, so no change to the
///         catalog can devalue something a player already owns (ECONOMY §19).
contract ItemRegistry is IItemRegistry, AccessControl {
    bytes32 public constant CATALOG_ADMIN = keccak256("CATALOG_ADMIN");

    /// @notice Item id 1 is reserved for Marks.
    uint16 public constant MARKS_ID = 1;

    mapping(uint16 => Item) private _items;
    uint16 public override itemCount;

    error IdMismatch(uint16 expected, uint16 given);
    error InvalidItem(uint16 id);
    error UnknownItem(uint16 id);

    constructor(address admin, address catalogAdmin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(CATALOG_ADMIN, catalogAdmin);
    }

    /// @notice Appends items. `firstId` must equal the next free id so a replayed or reordered deploy
    ///         script cannot silently shift ids.
    function addItems(uint16 firstId, Item[] calldata items) external onlyRole(CATALOG_ADMIN) {
        if (firstId != itemCount + 1) revert IdMismatch(itemCount + 1, firstId);
        if (uint256(firstId) + items.length > type(uint16).max) revert IdMismatch(itemCount + 1, firstId);
        for (uint256 i; i < items.length; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast) bounded by the check above
            uint16 id = firstId + uint16(i);
            Item calldata it = items[i];
            bool isMarks = it.class == ItemClass.MARKS;
            if (it.class == ItemClass.NONE || (isMarks != (id == MARKS_ID)) || it.profession > 3) revert InvalidItem(id);
            // Festival Tickets are per event and lapse with it: never sold, never stacked in the Pack
            if (it.class == ItemClass.TICKET && (it.tradable || it.npcBand || it.stack != 0)) revert InvalidItem(id);
            if (isMarks && (it.tradable || it.stack != 0)) revert InvalidItem(id);
            if (!isMarks && it.energyMilli == 0) revert InvalidItem(id);
            _items[id] = it;
            emit ItemAdded(id, it);
        }
        // forge-lint: disable-next-line(unsafe-typecast) bounded by the check above
        itemCount = firstId + uint16(items.length) - 1;
    }

    function item(uint16 id) external view returns (Item memory) {
        if (!exists(id)) revert UnknownItem(id);
        return _items[id];
    }

    function exists(uint16 id) public view returns (bool) {
        return id != 0 && id <= itemCount;
    }
}
