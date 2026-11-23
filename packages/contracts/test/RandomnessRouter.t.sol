// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {RandomnessRouter, IVRFV2PlusWrapper} from "../src/RandomnessRouter.sol";

contract MockWrapper is IVRFV2PlusWrapper {
    uint256 public price = 1.6e13;
    uint256 public nextId = 1;
    bytes public lastExtraArgs;
    uint32 public lastGas;

    function calculateRequestPriceNative(uint32, uint32) external view returns (uint256) {
        return price;
    }

    function requestRandomWordsInNative(uint32 gas, uint16, uint32, bytes calldata extraArgs) external payable returns (uint256) {
        require(msg.value == price, "fee");
        lastExtraArgs = extraArgs;
        lastGas = gas;
        return nextId++;
    }
}

contract RandomnessRouterTest is Test {
    MockWrapper internal wrapper;
    RandomnessRouter internal router;
    address internal game = makeAddr("game");

    function setUp() public {
        wrapper = new MockWrapper();
        router = new RandomnessRouter(wrapper, game);
        vm.deal(game, 1 ether);
    }

    function test_requestPaysExactFeeWithNativeExtraArgs() public {
        vm.prank(game);
        uint256 id = router.request{value: 1.6e13}();
        assertEq(id, 1);
        assertEq(wrapper.lastGas(), 100_000);
        assertEq(wrapper.lastExtraArgs(), abi.encodeWithSelector(bytes4(keccak256("VRF ExtraArgsV1")), true));
        assertEq(address(router).balance, 0, "router never keeps funds");
    }

    function test_onlyRequesterAndExactFee() public {
        vm.expectRevert(RandomnessRouter.OnlyRequester.selector);
        router.request{value: 1.6e13}();
        vm.prank(game);
        vm.expectRevert(abi.encodeWithSelector(RandomnessRouter.WrongFee.selector, 1.6e13, 2e13));
        router.request{value: 2e13}();
    }

    function test_onlyWrapperFulfills() public {
        uint256[] memory words = new uint256[](1);
        words[0] = 42;
        vm.expectRevert(RandomnessRouter.OnlyWrapper.selector);
        router.rawFulfillRandomWords(1, words);
        vm.prank(address(wrapper));
        router.rawFulfillRandomWords(1, words);
        assertEq(router.wordOf(1), 42);
        words[0] = 0;
        vm.prank(address(wrapper));
        router.rawFulfillRandomWords(2, words);
        assertEq(router.wordOf(2), 1, "zero word stays distinguishable from 'pending'");
        assertEq(router.wordOf(3), 0);
    }
}

/// @dev Against the real VRF v2.5 wrapper on BNB Chain. Skipped unless BSC_RPC_URL is set.
contract RandomnessRouterForkTest is Test {
    IVRFV2PlusWrapper internal constant WRAPPER = IVRFV2PlusWrapper(0x471506e6ADED0b9811D05B8cAc8Db25eE839Ac94);

    function test_fork_requestAndFulfill() public {
        string memory rpc = vm.envOr("BSC_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        vm.txGasPrice(0.05 gwei);
        address game = makeAddr("game");
        RandomnessRouter router = new RandomnessRouter(WRAPPER, game);
        uint256 fee = router.quote();
        assertGt(fee, 0);
        assertLt(fee, 0.0001 ether, "about $0.01 per request at 0.05 gwei");
        emit log_named_uint("VRF fee (wei) at 0.05 gwei", fee);

        vm.deal(game, 1 ether);
        vm.prank(game);
        uint256 id = router.request{value: fee}();
        assertGt(id, 0);

        // The real coordinator fulfills off-chain; on a fork we play the wrapper's callback.
        uint256[] memory words = new uint256[](1);
        words[0] = uint256(keccak256("word"));
        vm.prank(address(WRAPPER));
        router.rawFulfillRandomWords(id, words);
        assertEq(router.wordOf(id), words[0]);
    }
}
