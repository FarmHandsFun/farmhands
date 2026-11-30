// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console} from "forge-std/Script.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {ItemRegistry} from "../src/ItemRegistry.sol";
import {RecipeBook} from "../src/RecipeBook.sol";
import {CharacterRegistry} from "../src/CharacterRegistry.sol";
import {EconomyConfig} from "../src/EconomyConfig.sol";
import {GameItems} from "../src/GameItems.sol";
import {GameActions} from "../src/GameActions.sol";
import {Workshop} from "../src/Workshop.sol";
import {ProjectBoard} from "../src/ProjectBoard.sol";
import {QuestBook} from "../src/QuestBook.sol";
import {QuestBoard} from "../src/QuestBoard.sol";
import {Board} from "../src/Board.sol";
import {Shop} from "../src/Shop.sol";
import {Homestead} from "../src/Homestead.sol";
import {Drops} from "../src/Drops.sol";
import {RandomnessRouter} from "../src/RandomnessRouter.sol";

/// @notice Read-only check of a live deployment: the same hand-over Deploy.t.sol proves on the fixture, read from
///         deployments/<DEPLOY_ENV>.json on the real chain. Sends nothing.
///
///   DEPLOY_ENV=staging OWNER=0x.. MAYOR=0x.. TIMELOCK_DELAY=600 EVENT_LENGTH=3600 \
///   forge script script/CheckDeployment.s.sol --rpc-url bsc
contract CheckDeployment is Script {
    uint256 failures;

    function _check(bool ok, string memory what) internal {
        console.log(ok ? "ok  " : "FAIL", what);
        if (!ok) failures++;
    }

    function _at(string memory json, string memory key) internal pure returns (address) {
        return vm.parseJsonAddress(json, string.concat(".", key));
    }

    function run() external {
        string memory json =
            vm.readFile(string.concat(vm.projectRoot(), "/deployments/", vm.envString("DEPLOY_ENV"), ".json"));
        address owner = vm.envAddress("OWNER");
        address mayor = vm.envAddress("MAYOR");
        TimelockController timelock = TimelockController(payable(_at(json, "Timelock")));
        ItemRegistry reg = ItemRegistry(_at(json, "ItemRegistry"));
        RecipeBook book = RecipeBook(_at(json, "RecipeBook"));
        CharacterRegistry chars = CharacterRegistry(_at(json, "CharacterRegistry"));
        EconomyConfig cfg = EconomyConfig(_at(json, "EconomyConfig"));
        GameItems items = GameItems(_at(json, "GameItems"));
        Drops drops = Drops(_at(json, "Drops"));
        RandomnessRouter router = RandomnessRouter(payable(_at(json, "RandomnessRouter")));
        GameActions game = GameActions(_at(json, "GameActions"));
        Workshop workshop = Workshop(_at(json, "Workshop"));
        Board board = Board(_at(json, "Board"));
        Shop shop = Shop(_at(json, "Shop"));
        Homestead home = Homestead(_at(json, "Homestead"));
        ProjectBoard projects = ProjectBoard(_at(json, "ProjectBoard"));
        QuestBook questBook = QuestBook(_at(json, "QuestBook"));
        QuestBoard quests = QuestBoard(_at(json, "QuestBoard"));
        require(block.chainid == vm.parseJsonUint(json, ".chainId"), "wrong chain");

        // admin powers sit with the timelock, nothing left with the deployer
        IAccessControl[14] memory all = [
            IAccessControl(address(reg)),
            IAccessControl(address(book)),
            IAccessControl(address(chars)),
            IAccessControl(address(cfg)),
            IAccessControl(address(items)),
            IAccessControl(address(drops)),
            IAccessControl(address(game)),
            IAccessControl(address(workshop)),
            IAccessControl(address(board)),
            IAccessControl(address(shop)),
            IAccessControl(address(home)),
            IAccessControl(address(projects)),
            IAccessControl(address(questBook)),
            IAccessControl(address(quests))
        ];
        uint256 adminOk;
        for (uint256 i; i < all.length; ++i) {
            if (all[i].hasRole(bytes32(0), address(timelock)) && !all[i].hasRole(bytes32(0), owner)) adminOk++;
        }
        _check(adminOk == all.length, "all 14 contracts: admin is the timelock, not the owner");
        _check(timelock.getMinDelay() == vm.envOr("TIMELOCK_DELAY", uint256(48 hours)), "timelock delay");
        _check(timelock.hasRole(timelock.PROPOSER_ROLE(), owner), "owner proposes timelock calls");
        _check(!timelock.hasRole(bytes32(0), owner), "nobody administers the timelock itself");
        _check(
            cfg.hasRole(cfg.BOUNDS_ADMIN_ROLE(), address(timelock)) && !cfg.hasRole(cfg.BOUNDS_ADMIN_ROLE(), owner),
            "bounds admin"
        );
        _check(
            items.hasRole(items.FEE_ADMIN_ROLE(), address(timelock)) && !items.hasRole(items.FEE_ADMIN_ROLE(), owner),
            "fee admin"
        );

        // what the owner keeps: emergency switches and the append-only catalog; never a way to mint
        _check(
            game.hasRole(game.GUARDIAN_ROLE(), owner) && items.hasRole(items.GUARDIAN_ROLE(), owner)
                && cfg.hasRole(cfg.GUARDIAN_ROLE(), owner),
            "owner is guardian"
        );
        _check(!items.hasRole(items.MINTER_ROLE(), owner), "owner cannot mint");
        _check(
            !questBook.hasRole(questBook.CATALOG_ROLE(), owner) && !projects.hasRole(projects.CATALOG_ROLE(), owner)
                && !board.hasRole(board.CATALOG_ROLE(), owner) && !drops.hasRole(drops.CATALOG_ROLE(), owner)
                && !cfg.hasRole(cfg.CATALOG_ADMIN_ROLE(), owner),
            "content that pays rewards is timelock-only"
        );
        _check(
            reg.hasRole(reg.CATALOG_ADMIN(), owner) && book.hasRole(book.CATALOG_ADMIN(), owner)
                && shop.hasRole(shop.CATALOG_ROLE(), owner),
            "owner keeps the value-free catalog"
        );
        _check(
            cfg.hasRole(cfg.ECONOMY_ROLE(), mayor) && questBook.hasRole(questBook.QUEST_ROLE(), mayor), "Mayor roles"
        );

        // catalog and wiring
        _check(reg.itemCount() == 106 && book.recipeCount() == 52 && cfg.eventCount() == 8, "items, recipes, events");
        _check(
            projects.projectCount() == 3 && questBook.questCount() == 23 && reg.drops(2).length == 4,
            "projects, quests, drops"
        );
        _check(cfg.eventLength() == vm.envOr("EVENT_LENGTH", uint256(7 days)), "event length");
        _check(address(drops.router()) == address(router) && router.requester() == address(drops), "Drops <-> router");
        _check(chars.hasRole(chars.REGISTRAR_ROLE(), address(game)), "GameActions registers farmhands");
        // the dev seed grants the owner WRITER_ROLE for test fixtures; on a real chain nobody but the game may
        _check(!chars.hasRole(chars.WRITER_ROLE(), owner), "owner cannot change farmhands' XP, recipes or badges");
        _check(!chars.hasRole(chars.REGISTRAR_ROLE(), owner), "owner cannot create farmhands");
        _check(
            game.hasRole(game.MODULE_ROLE(), address(workshop)) && game.hasRole(game.MODULE_ROLE(), address(home)),
            "Ember modules"
        );
        _check(!game.hasRole(game.MODULE_ROLE(), address(board)), "Board never touches Ember");
        _check(
            drops.hasRole(drops.COLLECTOR_ROLE(), address(game))
                && game.hasRole(game.PROJECT_ROLE(), address(projects)),
            "drops and project roles"
        );
        _check(shop.pimOffer()[0] != 0, "Pim has stock");
        console.log("paused (GameActions):", game.paused(), "chapters started:", projects.chapterStart() != 0);

        require(failures == 0, "deployment check failed");
        console.log("deployment check passed");
    }
}
