// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IItemRegistry} from "./interfaces/IItemRegistry.sol";

/// @title ItemRegistry
/// @notice Append-only item catalog and rare drop tables. Items can be added, never edited or removed, so no
///         change to the catalog can devalue something a player already owns (ECONOMY §19).
contract ItemRegistry is IItemRegistry, AccessControl {
    bytes32 public constant CATALOG_ADMIN = keccak256("CATALOG_ADMIN");

    /// @notice Item id 1 is reserved for Marks.
    uint16 public constant MARKS_ID = 1;
    /// @notice Rare drop E = E_action / chance (ECONOMY §5), with E_action = 5E.
    uint256 public constant RARE_ACTION_MILLI_E = 5_000;
    uint32 public constant MAX_DROP_PPM = 100_000; // 10% per entry
    uint256 public constant MAX_DROPS = 16; // per profession over all regions, keeps settle gas bounded
    uint8 public constant MAX_PROFESSIONS = 6; // matches CharacterRegistry: room for professions added later
    uint8 public constant MAX_REGION = 15; // 0 Loamwick, 1 Silverfell, room for 14 more

    mapping(uint16 => Item) private _items;
    mapping(uint16 => Details) private _details;
    mapping(uint8 => Drop[]) private _drops;
    uint16 public override itemCount;

    error IdMismatch(uint16 expected, uint16 given);
    error InvalidItem(uint16 id);
    error UnknownItem(uint16 id);
    error InvalidDrop(uint16 id);

    constructor(address admin, address catalogAdmin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(CATALOG_ADMIN, catalogAdmin);
    }

    /// @notice Appends items with their class data. `firstId` must equal the next free id so a replayed or
    ///         reordered deploy script cannot silently shift ids.
    function addItems(uint16 firstId, Item[] calldata items, Details[] calldata details_) external onlyRole(CATALOG_ADMIN) {
        if (firstId != itemCount + 1) revert IdMismatch(itemCount + 1, firstId);
        if (items.length != details_.length) revert InvalidItem(firstId);
        if (uint256(firstId) + items.length > type(uint16).max) revert IdMismatch(itemCount + 1, firstId);
        for (uint256 i; i < items.length; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast) bounded by the check above
            uint16 id = firstId + uint16(i);
            Item calldata it = items[i];
            bool isMarks = it.class == ItemClass.MARKS;
            if (it.class == ItemClass.NONE || (isMarks != (id == MARKS_ID)) || it.profession > MAX_PROFESSIONS) revert InvalidItem(id);
            if (isMarks && (it.tradable || it.stack != 0)) revert InvalidItem(id);
            if (!isMarks && it.energyMilli == 0) revert InvalidItem(id);
            // Festival Tickets are per event and lapse with it: never sold, never stacked in the Pack
            if (it.class == ItemClass.TICKET && (it.tradable || it.npcBand || it.stack != 0)) revert InvalidItem(id);
            if (!_detailsOk(it, details_[i])) revert InvalidItem(id);
            _items[id] = it;
            _details[id] = details_[i];
            emit ItemAdded(id, it, details_[i]);
        }
        // forge-lint: disable-next-line(unsafe-typecast) bounded by the check above
        itemCount = firstId + uint16(items.length) - 1;
    }

    /// @notice Appends one entry to a profession's rare drop table. Its E must match its chance exactly, so
    ///         a data mistake can't make a drop worth more at the NPC collector than the work behind it.
    function addDrop(uint8 profession, uint16 id, uint32 ppm) external onlyRole(CATALOG_ADMIN) {
        if (profession == 0 || profession > MAX_PROFESSIONS || !exists(id) || ppm == 0 || ppm > MAX_DROP_PPM) revert InvalidDrop(id);
        ItemClass c = _items[id].class;
        if (c == ItemClass.MARKS || c == ItemClass.T0 || c == ItemClass.TICKET) revert InvalidDrop(id);
        if (_items[id].energyMilli != RARE_ACTION_MILLI_E * 1e6 / ppm) revert InvalidDrop(id);
        Drop[] storage table = _drops[profession];
        if (table.length >= MAX_DROPS) revert InvalidDrop(id);
        for (uint256 i; i < table.length; ++i) {
            if (table[i].item == id) revert InvalidDrop(id);
        }
        table.push(Drop(id, ppm));
        emit DropAdded(profession, id, ppm);
    }

    function item(uint16 id) external view returns (Item memory) {
        if (!exists(id)) revert UnknownItem(id);
        return _items[id];
    }

    function details(uint16 id) external view returns (Details memory) {
        if (!exists(id)) revert UnknownItem(id);
        return _details[id];
    }

    function drops(uint8 profession) external view returns (Drop[] memory) {
        return _drops[profession];
    }

    /// @notice E of `qty` × `id` handed out as a content reward (quests, bundles). Reverts for what content may
    ///         never give away: rare finds and showpieces (T3), tools, scrolls, tickets and Marks. Those only come
    ///         from work, VRF drops and the market, so no catalog entry can create value out of nothing.
    function rewardE(uint16 id, uint256 qty) external view returns (uint256) {
        if (!exists(id)) revert UnknownItem(id);
        ItemClass c = _items[id].class;
        if (c != ItemClass.T0 && c != ItemClass.T1 && c != ItemClass.COMPONENT && c != ItemClass.FOOD && c != ItemClass.KIT
            && c != ItemClass.DECOR) revert InvalidItem(id);
        return uint256(_items[id].energyMilli) * qty;
    }

    function exists(uint16 id) public view returns (bool) {
        return id != 0 && id <= itemCount;
    }

    /// @dev Each class sets exactly its own fields, with sane values; everything else stays 0.
    function _detailsOk(Item calldata it, Details calldata d) private pure returns (bool) {
        ItemClass c = it.class;
        bool t0 = c == ItemClass.T0;
        bool tool = d.yieldBps != 0; // TOOL class, or a T3 gem tool
        bool decor = c == ItemClass.DECOR;
        if ((d.cycleSec != 0) != t0) return false;
        if (t0) {
            if (it.profession == 0 || d.unlockKind > 2 || d.region > MAX_REGION || (d.unlockKind == 0) != (d.unlockValue == 0)) return false;
        } else if (d.seedMilliMarks != 0 || d.unlockKind != 0 || d.unlockValue != 0 || d.region != 0) {
            return false;
        }
        if ((c == ItemClass.TOOL && !tool) || (tool && c != ItemClass.TOOL && c != ItemClass.T3)) return false;
        if ((d.repairKits != 0) != tool || (tool && (it.profession == 0 || it.stack != 5))) return false;
        if ((d.durability != 0) != (tool || c == ItemClass.KIT)) return false;
        if ((d.restoreBps != 0) != (c == ItemClass.FOOD) || d.restoreBps >= 10_000) return false;
        if (d.charm != 0 && !decor && c != ItemClass.T3) return false; // T3 showpieces can be placed too
        if (!decor && (d.storageSlots != 0 || d.maxPlaced != 0)) return false;
        return (d.storageSlots == 0) == (d.maxPlaced == 0);
    }
}
