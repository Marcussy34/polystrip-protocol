// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IRuleArbitrator} from "./IRuleArbitrator.sol";

/// @title FastChallengeArbitrator
/// @notice Demo sandbox arbitrator ($5 USDC.e bond) that settles Hunter disputes via EIP-712 signed ruling
///         from `rulingSigner`, enabling rapid live slashing demos on Polygon fork without multi-day UMA DVM waits.
contract FastChallengeArbitrator is IRuleArbitrator, EIP712 {
    error OnlyRegistry();
    error InvalidSigner();
    error RulingAlreadySettled();
    error ArbitrationNotFound();
    error ZeroAddress();

    bytes32 public constant RULING_TYPEHASH =
        keccak256("FastChallengeRuling(bytes32 arbitrationId,bool challengerWon,bytes32 witnessHash)");

    struct Arbitration {
        bytes32 edgeId;
        bytes32 witnessHash;
        bool exists;
        bool settled;
        bool challengerWon;
    }

    uint256 public immutable override bondAmount;
    address public immutable rulingSigner;
    address public registry;
    address public immutable deployer;
    uint256 public nonce;

    mapping(bytes32 => Arbitration) public arbitrations;

    event ArbitrationRequested(
        bytes32 indexed arbitrationId,
        bytes32 indexed edgeId,
        bytes32 conditionIdA,
        bytes32 conditionIdB,
        bytes32 witnessHash,
        address proposer,
        address challenger
    );
    event RulingSubmitted(bytes32 indexed arbitrationId, bool challengerWon, bytes32 witnessHash);

    modifier onlyRegistry() {
        if (msg.sender != registry) revert OnlyRegistry();
        _;
    }

    constructor(uint256 bondAmount_, address rulingSigner_) EIP712("PolyStripFastArbitrator", "1") {
        if (rulingSigner_ == address(0)) revert ZeroAddress();
        bondAmount = bondAmount_;
        rulingSigner = rulingSigner_;
        deployer = msg.sender;
    }

    function setRegistry(address registry_) external {
        if (msg.sender != deployer || registry != address(0)) revert OnlyRegistry();
        if (registry_ == address(0)) revert ZeroAddress();
        registry = registry_;
    }

    function requestArbitration(
        bytes32 edgeId,
        bytes32 conditionIdA,
        bytes32 conditionIdB,
        bytes32 witnessHash,
        address proposer,
        address challenger
    ) external override onlyRegistry returns (bytes32 arbitrationId) {
        arbitrationId = keccak256(abi.encode(edgeId, witnessHash, ++nonce, block.timestamp));
        arbitrations[arbitrationId] = Arbitration({
            edgeId: edgeId,
            witnessHash: witnessHash,
            exists: true,
            settled: false,
            challengerWon: false
        });
        emit ArbitrationRequested(arbitrationId, edgeId, conditionIdA, conditionIdB, witnessHash, proposer, challenger);
    }

    function submitRuling(bytes32 arbitrationId, bool challengerWon, bytes calldata signature) external {
        Arbitration storage arb = arbitrations[arbitrationId];
        if (!arb.exists) revert ArbitrationNotFound();
        if (arb.settled) revert RulingAlreadySettled();

        bytes32 structHash = keccak256(abi.encode(RULING_TYPEHASH, arbitrationId, challengerWon, arb.witnessHash));
        bytes32 digest = _hashTypedDataV4(structHash);
        address recovered = ECDSA.recover(digest, signature);
        if (recovered != rulingSigner) revert InvalidSigner();

        arb.settled = true;
        arb.challengerWon = challengerWon;
        emit RulingSubmitted(arbitrationId, challengerWon, arb.witnessHash);
    }

    function getArbitrationResult(bytes32 arbitrationId)
        external
        view
        override
        returns (bool settled, bool challengerWon)
    {
        Arbitration storage arb = arbitrations[arbitrationId];
        return (arb.settled, arb.challengerWon);
    }
}
