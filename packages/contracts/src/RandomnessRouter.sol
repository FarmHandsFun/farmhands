// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice Chainlink VRF v2.5 direct-funding wrapper (BSC: 0x471506e6ADED0b9811D05B8cAc8Db25eE839Ac94).
interface IVRFV2PlusWrapper {
    function calculateRequestPriceNative(uint32 callbackGasLimit, uint32 numWords) external view returns (uint256);
    function requestRandomWordsInNative(
        uint32 callbackGasLimit,
        uint16 requestConfirmations,
        uint32 numWords,
        bytes calldata extraArgs
    ) external payable returns (uint256 requestId);
}

/// @title RandomnessRouter
/// @notice Requests one random word per work batch and stores it; GameActions settles drops from it later
///         (TECHSPEC §8). The player pays the VRF fee in the same transaction. Replaceable via timelock.
/// @dev The callback only stores the word (~45k gas), so a 100k callback limit is enough and cheap.
contract RandomnessRouter {
    uint32 public constant CALLBACK_GAS_LIMIT = 100_000;
    uint16 public constant CONFIRMATIONS = 3; // BSC minimum
    // VRFV2PlusClient._argsToBytes(ExtraArgsV1({nativePayment: true}))
    bytes private constant EXTRA_ARGS = abi.encodeWithSelector(bytes4(0x92fd1338), true);

    IVRFV2PlusWrapper public immutable wrapper;
    address public immutable requester; // GameActions proxy

    /// @dev 0 = not fulfilled yet. A real word of 0 is stored as 1 (bias 2^-256).
    mapping(uint256 => uint256) public wordOf;

    event RandomnessRequested(uint256 indexed requestId, uint256 fee);
    event RandomnessFulfilled(uint256 indexed requestId, uint256 word);

    error OnlyRequester();
    error OnlyWrapper();
    error WrongFee(uint256 expected, uint256 sent);

    constructor(IVRFV2PlusWrapper wrapper_, address requester_) {
        wrapper = wrapper_;
        requester = requester_;
    }

    /// @notice Current price of one request, in wei. Depends on tx.gasprice, so read it in the same tx.
    function quote() public view returns (uint256) {
        return wrapper.calculateRequestPriceNative(CALLBACK_GAS_LIMIT, 1);
    }

    /// @notice Must be sent exactly `quote()`: the wrapper keeps any overpayment, so we never overpay.
    function request() external payable returns (uint256 requestId) {
        if (msg.sender != requester) revert OnlyRequester();
        uint256 fee = quote();
        if (msg.value != fee) revert WrongFee(fee, msg.value);
        requestId = wrapper.requestRandomWordsInNative{value: fee}(CALLBACK_GAS_LIMIT, CONFIRMATIONS, 1, EXTRA_ARGS);
        emit RandomnessRequested(requestId, fee);
    }

    /// @notice Called by the wrapper once the VRF proof is verified on-chain.
    function rawFulfillRandomWords(uint256 requestId, uint256[] calldata randomWords) external {
        if (msg.sender != address(wrapper)) revert OnlyWrapper();
        uint256 word = randomWords[0] == 0 ? 1 : randomWords[0];
        wordOf[requestId] = word;
        emit RandomnessFulfilled(requestId, word);
    }
}
