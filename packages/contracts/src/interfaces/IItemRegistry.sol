// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @dev Room for professions added later (PRD roadmap: a fourth profession), shared by every immutable contract
///      that stores per-profession data. Only CharacterRegistry.activeProfessions can be chosen.
uint8 constant MAX_PROFESSIONS = 6;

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
        uint8 profession; // 0 none, 1 farmer, 2 miner, 3 woodcutter (tools: the profession that uses them)
        bool tradable; // may be listed on Market Row
        bool npcBand; // sold by the NPC shop (ceiling) and bought by the NPC collector (floor)
    }

    /// @notice Class-specific data, written together with the item. Fields of other classes must be 0.
    struct Details {
        uint32 cycleSec; // T0: gather cycle
        uint32 seedMilliMarks; // T0: seed cost before sink scale
        uint8 unlockKind; // T0: 0 none, 1 profession level, 2 Farm Rank
        uint8 unlockValue; // T0
        uint8 region; // T0: 0 Loamwick, 1 Silverfell
        uint16 yieldBps; // tools (TOOL class, or a T3 gem tool); 0 = not a tool
        uint16 durability; // TOOL: max durability; KIT: durability restored per kit
        uint8 repairKits; // TOOL: kits per repair
        uint16 restoreBps; // FOOD: Ember restored = E × restoreBps, always < 1× E
        uint16 charm; // DECOR, or a T3 showpiece that can be placed
        uint8 storageSlots; // DECOR: extra storage while placed (Crate)
        uint8 maxPlaced; // DECOR: how many may be placed at once (0 = no limit beyond plots)
    }

    struct Drop {
        uint16 item;
        uint32 ppm; // chance per collect, parts per million, before Guard drop scale and level bonus
    }

    event ItemAdded(uint16 indexed id, Item item, Details details);
    event DropAdded(uint8 indexed profession, uint16 indexed item, uint32 ppm);

    function item(uint16 id) external view returns (Item memory);
    function details(uint16 id) external view returns (Details memory);
    function drops(uint8 profession) external view returns (Drop[] memory);
    function itemCount() external view returns (uint16);
    function exists(uint16 id) external view returns (bool);
    function rewardE(uint16 id, uint256 qty) external view returns (uint256);
}
