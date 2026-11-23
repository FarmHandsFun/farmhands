// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {CharacterRegistry} from "../src/CharacterRegistry.sol";
import {IAgentID} from "../src/interfaces/IAgentID.sol";
import {MockAgentID, NamelessAgentID} from "./mocks/Mocks.sol";

contract CharacterRegistryTest is Test {
    CharacterRegistry internal reg;
    MockAgentID internal agentId;
    address internal admin = makeAddr("admin");
    address internal game = makeAddr("game");
    address internal wren = makeAddr("wren");
    address internal tock = makeAddr("tock");

    function setUp() public {
        agentId = new MockAgentID();
        agentId.set(wren, "wren");
        agentId.set(tock, "tock");
        reg = new CharacterRegistry(admin, agentId);
        vm.startPrank(admin);
        reg.grantRole(reg.REGISTRAR_ROLE(), game);
        reg.grantRole(reg.WRITER_ROLE(), game);
        vm.stopPrank();
    }

    function test_registerUsesAgentIdHandle() public {
        vm.prank(game);
        uint32 id = reg.register(wren, 3);
        assertEq(id, 1);
        assertEq(reg.charOf(wren), 1);
        assertEq(reg.nameOf(1), "wren");
        assertEq(reg.charOfName(keccak256("wren")), 1);
        assertEq(reg.ownerOf(1), wren);
        assertEq(reg.professionOf(1), 3);
        assertEq(reg.farmRank(1), 1);
        assertEq(reg.characterCount(), 1);
        uint32[6] memory n = reg.professionCounts();
        assertEq(n[0] + n[1], 0);
        assertEq(n[2], 1);
    }

    function test_oneCharacterPerAddress() public {
        vm.startPrank(game);
        reg.register(wren, 1);
        vm.expectRevert(CharacterRegistry.AlreadyClaimed.selector);
        reg.register(wren, 2);
        vm.stopPrank();
    }

    function test_noAgentIdNoCharacter() public {
        vm.prank(game);
        vm.expectRevert(CharacterRegistry.NoAgentId.selector);
        reg.register(makeAddr("bot"), 1);

        CharacterRegistry nameless = new CharacterRegistry(admin, new NamelessAgentID());
        bytes32 role = nameless.REGISTRAR_ROLE();
        vm.prank(admin);
        nameless.grantRole(role, game);
        vm.prank(game);
        vm.expectRevert(CharacterRegistry.NoAgentId.selector);
        nameless.register(wren, 1);
    }

    function test_onlyRolesWrite() public {
        vm.startPrank(wren);
        vm.expectRevert();
        reg.register(wren, 1);
        vm.stopPrank();
        vm.prank(game);
        reg.register(wren, 1);
        vm.startPrank(wren);
        vm.expectRevert();
        reg.addFarmXp(1, 1);
        vm.expectRevert();
        reg.learn(1, 1);
        vm.expectRevert();
        reg.awardBadge(1, 1);
        vm.expectRevert();
        reg.setProfession(1, 2);
        vm.stopPrank();
    }

    function test_badProfessionAndUnknownCharacter() public {
        vm.startPrank(game);
        vm.expectRevert(CharacterRegistry.BadProfession.selector);
        reg.register(wren, 0);
        vm.expectRevert(CharacterRegistry.BadProfession.selector);
        reg.register(wren, 4);
        vm.expectRevert(CharacterRegistry.UnknownCharacter.selector);
        reg.addFarmXp(9, 1);
        vm.expectRevert(CharacterRegistry.UnknownCharacter.selector);
        reg.learn(9, 1);
        vm.expectRevert(CharacterRegistry.BadProfession.selector);
        reg.addProfXp(1, 0, 1);
        vm.stopPrank();
        vm.expectRevert(CharacterRegistry.BadProfession.selector);
        reg.profLevel(1, 9);
    }

    function test_laterProfessionsOpenOnlyUpAndOnlyByAdmin() public {
        vm.prank(game);
        reg.register(wren, 1);
        assertEq(reg.profLevel(1, 4), 1, "room for profession 4 exists before it opens");

        vm.prank(game);
        vm.expectRevert(CharacterRegistry.BadProfession.selector);
        reg.setProfession(1, 4); // not open yet
        vm.prank(game);
        vm.expectRevert();
        reg.enableProfessions(4); // the game modules can't open one

        vm.startPrank(admin);
        reg.enableProfessions(4);
        vm.expectRevert(CharacterRegistry.BadProfession.selector);
        reg.enableProfessions(3); // never back down: a Keeper of profession 4 must stay valid
        vm.expectRevert(CharacterRegistry.BadProfession.selector);
        reg.enableProfessions(7);
        vm.stopPrank();

        vm.startPrank(game);
        reg.addProfXp(1, 1, 500_000);
        reg.setProfession(1, 4);
        reg.addProfXp(1, 4, 100_000);
        vm.stopPrank();
        assertEq(reg.character(1).profXp[0], 500_000, "Farmer XP kept");
        assertEq(reg.character(1).profXp[3], 100_000);
        assertEq(reg.professionCounts()[3], 1);
    }

    function test_thresholdsMatchEconomyFormula() public view {
        // Same vectors as sim/farmsim/rules.py: ceil(coef × L^2.1 × 1000)
        assertEq(reg.profThreshold(1), 0);
        assertEq(reg.profThreshold(2), 28_724);
        assertEq(reg.profThreshold(5), 196_749);
        assertEq(reg.profThreshold(50), 24_769_191);
        assertEq(reg.rankThreshold(5), 293_655);
        assertEq(reg.rankThreshold(50), 36_968_941);
        assertEq(reg.rankThreshold(0), type(uint64).max);
        assertEq(reg.rankThreshold(51), type(uint64).max);
    }

    function test_levelsFollowXp() public {
        vm.startPrank(game);
        reg.register(wren, 2);
        reg.addProfXp(1, 2, 196_748);
        assertEq(reg.profLevel(1, 2), 4);
        reg.addProfXp(1, 2, 1);
        assertEq(reg.profLevel(1, 2), 5);
        reg.addFarmXp(1, 293_655);
        assertEq(reg.farmRank(1), 5);
        reg.addFarmXp(1, 100_000_000);
        assertEq(reg.farmRank(1), 50, "capped at 50");
        vm.stopPrank();
    }

    function test_professionSwitchKeepsXpAndCounts() public {
        vm.startPrank(game);
        reg.register(wren, 1);
        reg.register(tock, 1);
        reg.addProfXp(1, 1, 500_000);
        reg.setProfession(1, 2);
        reg.setProfession(1, 2); // no-op
        vm.stopPrank();
        assertEq(reg.professionOf(1), 2);
        assertEq(reg.character(1).profXp[0], 500_000, "Farmer XP kept");
        uint32[6] memory n = reg.professionCounts();
        assertEq(n[0], 1);
        assertEq(n[1], 1);
    }

    function test_recipesAndBadgesAreMonotonic() public {
        vm.startPrank(game);
        reg.register(wren, 1);
        reg.learn(1, 30);
        reg.learn(1, 30); // idempotent, no second event
        reg.awardBadge(1, 1);
        reg.awardBadge(1, 1);
        vm.stopPrank();
        assertTrue(reg.knows(1, 30));
        assertFalse(reg.knows(1, 31));
        assertTrue(reg.hasBadge(1, 1));
        assertFalse(reg.hasBadge(1, 2));
        // there is no function that clears a recipe, a badge, or XP
        bytes4[3] memory forbidden = [bytes4(keccak256("unlearn(uint32,uint16)")), bytes4(keccak256("revokeBadge(uint32,uint16)")), bytes4(keccak256("setFarmXp(uint32,uint64)"))];
        for (uint256 i; i < 3; ++i) {
            (bool ok,) = address(reg).call(abi.encodeWithSelector(forbidden[i], uint32(1), uint16(1)));
            assertFalse(ok);
        }
    }

    function testFuzz_xpNeverDecreases(uint64[8] memory adds) public {
        vm.startPrank(game);
        reg.register(wren, 1);
        uint64 total;
        uint8 lastRank = 1;
        for (uint256 i; i < adds.length; ++i) {
            uint64 a = uint64(bound(adds[i], 0, 5_000_000));
            reg.addFarmXp(1, a);
            total += a;
            uint8 r = reg.farmRank(1);
            assertGe(r, lastRank);
            lastRank = r;
        }
        vm.stopPrank();
        assertEq(reg.character(1).farmXp, total);
    }
}

/// @dev Runs against the real SPACE ID Agent ID on BNB Chain. Needs BSC_RPC_URL plus a holder to test with:
///      AGENT_ID_HOLDER (address) and AGENT_ID_HANDLE (its name without ".ai"). Skipped otherwise, so no
///      personal wallet ever lives in the repo.
contract CharacterRegistryForkTest is Test {
    IAgentID internal constant AGENT_ID = IAgentID(0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F);

    function test_fork_registerWithRealAgentId() public {
        string memory rpc = vm.envOr("BSC_RPC_URL", string(""));
        address holder = vm.envOr("AGENT_ID_HOLDER", address(0));
        string memory handle = vm.envOr("AGENT_ID_HANDLE", string(""));
        if (bytes(rpc).length == 0 || holder == address(0) || bytes(handle).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        address admin = makeAddr("admin");
        CharacterRegistry reg = new CharacterRegistry(admin, AGENT_ID);
        bytes32 role = reg.REGISTRAR_ROLE();
        vm.prank(admin);
        reg.grantRole(role, address(this));

        uint32 id = reg.register(holder, 2);
        assertEq(reg.nameOf(id), handle);

        vm.expectRevert(CharacterRegistry.NoAgentId.selector);
        reg.register(makeAddr("no-agent-id"), 1);
    }
}
