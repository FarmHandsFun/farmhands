// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice Append-only item catalog (TECHSPEC §4). Definitions never change once added.
interface IItemRegistry {
    enum ItemClass {
        NONE,
        MARKS,
        T0,
        T1,
        COMPONENT,
        TOOL,
        FOOD,
        DECOR,
        T3,
        SCROLL,
        TICKET,
        KIT
    }

    struct Item {
        uint64 energyMilli; // E × 1000 (E is not always whole, e.g. Nails = 3.4E)
        uint16 stack; // Pack stack size; 0 = not counted in Pack slots
        ItemClass class;
        uint8 profession; // 0 none, 1 farmer, 2 miner, 3 woodcutter
        bool tradable; // may be listed on Market Row
        bool npcBand; // sold by the NPC shop (ceiling) and bought by the NPC collector (floor)
    }

    event ItemAdded(uint16 indexed id, Item item);

    function item(uint16 id) external view returns (Item memory);
    function itemCount() external view returns (uint16);
    function exists(uint16 id) external view returns (bool);
}
