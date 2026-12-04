// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IPositionAdapter} from "./adapters/IPositionAdapter.sol";
import {IRuleArbitrator} from "./arbitrators/IRuleArbitrator.sol";

interface IJuniorAssetsView {
    function juniorAssets() external view returns (uint256);
}

/// @title ImplicationRegistry
/// @notice Manages the full lifecycle of logically linked Polymarket V1 pairs (A => B):
///         PROPOSED (cap=0 warmup) -> CHALLENGED -> ACTIVE (signed CLOB quote >= $0.92) -> FROZEN/CLOSED -> SETTLED/REJECTED.
contract ImplicationRegistry is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum EdgeState {
        NONE,
        PROPOSED,
        CHALLENGED,
        ACTIVE,
        FROZEN,
        CLOSED,
        SETTLED,
        REJECTED
    }

    struct Edge {
        bytes32 conditionIdA;
        bytes32 conditionIdB;
        address proposer;
        address challenger;
        uint64 expectedEndA;
        uint64 expectedEndB;
        uint64 disputeBuffer;
        uint64 tMax;
        uint64 warmupEnd;
        uint256 maxCapacityUsdc;
        uint256 proposalBondLocked;
        bytes32 evidenceHash;
        bytes32 witnessHash;
        bytes32 arbitrationId;
        EdgeState state;
        bool wasChallenged;
        bool bondsInArbitrator;
    }

    struct ClobQuote {
        bytes32 edgeId;
        uint256 askYesB;
        uint256 askNoA;
        uint64 observedAt;
    }

    error ConditionNotBinaryV1();
    error ConditionResolved();
    error SameCondition();
    error EdgeExists();
    error InvalidHorizon();
    error InvalidState();
    error WarmupEnded();
    error AlreadyChallenged();
    error BeforeWarmupEnd();
    error OnlyProposer();
    error OnlyVault();
    error WrongEdgeId();
    error StaleQuote();
    error WrongSigner();
    error PairPricedAsBroken();
    error CapAboveJunior();
    error ArbitrationNotSettled();
    error NeitherLegResolved();
    error ZeroAddress();
    error VaultAlreadySet();

    bytes32 public constant CLOB_QUOTE_TYPEHASH =
        keccak256("ClobQuote(bytes32 edgeId,uint256 askYesB,uint256 askNoA,uint64 observedAt)");

    uint256 public constant MIN_ACTIVATION_QUOTE = 0.92e6;
    uint256 public constant MAX_QUOTE_AGE = 120;

    IERC20 public immutable usdc;
    IPositionAdapter public immutable adapter;
    IRuleArbitrator public immutable arbitrator;
    IJuniorAssetsView public immutable creditVault;
    address public immutable quoteSigner;
    address public immutable deployer;
    address public vault;

    uint64 public immutable warmupPeriod;
    uint64 public immutable maxHorizon;
    uint256 public immutable maxEdgeCapBpsOfJunior;

    mapping(bytes32 => Edge) public edges;
    bytes32[] public edgeIds;

    event EdgeProposed(
        bytes32 indexed edgeId,
        address indexed proposer,
        bytes32 conditionIdA,
        bytes32 conditionIdB,
        bytes32 evidenceHash,
        uint64 warmupEnd
    );
    event EdgeChallenged(
        bytes32 indexed edgeId, address indexed challenger, bytes32 witnessHash, bytes32 arbitrationId
    );
    event EdgeRejected(bytes32 indexed edgeId, address indexed challenger, uint256 bondPaid);
    event EdgeActivated(bytes32 indexed edgeId, uint256 maxCapacityUsdc, uint256 askYesB, uint256 askNoA);
    event EdgeFrozen(bytes32 indexed edgeId, address indexed challenger, bytes32 witnessHash);
    event EdgeSettled(bytes32 indexed edgeId);

    constructor(
        address usdc_,
        address adapter_,
        address arbitrator_,
        address creditVault_,
        address quoteSigner_,
        uint64 warmupPeriod_,
        uint64 maxHorizon_,
        uint256 maxEdgeCapBpsOfJunior_
    ) EIP712("PolyStripRegistry", "1") {
        if (
            usdc_ == address(0) || adapter_ == address(0) || arbitrator_ == address(0)
                || creditVault_ == address(0) || quoteSigner_ == address(0)
        ) revert ZeroAddress();

        usdc = IERC20(usdc_);
        adapter = IPositionAdapter(adapter_);
        arbitrator = IRuleArbitrator(arbitrator_);
        creditVault = IJuniorAssetsView(creditVault_);
        quoteSigner = quoteSigner_;
        warmupPeriod = warmupPeriod_;
        maxHorizon = maxHorizon_;
        maxEdgeCapBpsOfJunior = maxEdgeCapBpsOfJunior_;
        deployer = msg.sender;
    }

    function setVault(address vault_) external {
        if (msg.sender != deployer) revert OnlyVault();
        if (vault != address(0)) revert VaultAlreadySet();
        if (vault_ == address(0)) revert ZeroAddress();
        vault = vault_;
    }

    function computeEdgeId(bytes32 conditionIdA, bytes32 conditionIdB) public pure returns (bytes32) {
        return keccak256(abi.encode(conditionIdA, conditionIdB));
    }

    function getEdge(bytes32 edgeId) external view returns (Edge memory) {
        return edges[edgeId];
    }

    function getEdgeCount() external view returns (uint256) {
        return edgeIds.length;
    }

    function proposeEdge(
        bytes32 conditionIdA,
        bytes32 conditionIdB,
        uint64 expectedEndA,
        uint64 expectedEndB,
        uint64 disputeBuffer,
        bytes32 evidenceHash
    ) external nonReentrant returns (bytes32 edgeId) {
        if (conditionIdA == conditionIdB) revert SameCondition();
        if (!adapter.isValidBinaryCondition(conditionIdA) || !adapter.isValidBinaryCondition(conditionIdB)) {
            revert ConditionNotBinaryV1();
        }
        if (adapter.isResolved(conditionIdA) || adapter.isResolved(conditionIdB)) {
            revert ConditionResolved();
        }

        edgeId = computeEdgeId(conditionIdA, conditionIdB);
        if (edges[edgeId].state != EdgeState.NONE) revert EdgeExists();

        uint64 maxEnd = expectedEndA >= expectedEndB ? expectedEndA : expectedEndB;
        uint64 tMax = maxEnd + disputeBuffer;
        uint64 warmupEnd = uint64(block.timestamp) + warmupPeriod;
        if (tMax < warmupEnd || tMax > uint64(block.timestamp) + maxHorizon) {
            revert InvalidHorizon();
        }

        uint256 bond = arbitrator.bondAmount();
        usdc.safeTransferFrom(msg.sender, address(this), bond);

        edges[edgeId] = Edge({
            conditionIdA: conditionIdA,
            conditionIdB: conditionIdB,
            proposer: msg.sender,
            challenger: address(0),
            expectedEndA: expectedEndA,
            expectedEndB: expectedEndB,
            disputeBuffer: disputeBuffer,
            tMax: tMax,
            warmupEnd: warmupEnd,
            maxCapacityUsdc: 0,
            proposalBondLocked: bond,
            evidenceHash: evidenceHash,
            witnessHash: bytes32(0),
            arbitrationId: bytes32(0),
            state: EdgeState.PROPOSED,
            wasChallenged: false,
            bondsInArbitrator: false
        });
        edgeIds.push(edgeId);

        emit EdgeProposed(edgeId, msg.sender, conditionIdA, conditionIdB, evidenceHash, warmupEnd);
    }

    function challengeEdge(bytes32 edgeId, bytes32 witnessHash) external nonReentrant returns (bytes32 arbitrationId) {
        Edge storage edge = edges[edgeId];
        if (edge.state != EdgeState.PROPOSED) revert InvalidState();
        if (block.timestamp >= edge.warmupEnd) revert WarmupEnded();
        if (edge.wasChallenged) revert AlreadyChallenged();

        uint256 bond = arbitrator.bondAmount();
        usdc.safeTransferFrom(msg.sender, address(this), bond);

        edge.state = EdgeState.CHALLENGED;
        edge.challenger = msg.sender;
        edge.witnessHash = witnessHash;
        edge.wasChallenged = true;

        uint256 balBefore = usdc.balanceOf(address(this));
        usdc.forceApprove(address(arbitrator), bond * 2);
        arbitrationId = arbitrator.requestArbitration(
            edgeId, edge.conditionIdA, edge.conditionIdB, witnessHash, edge.proposer, msg.sender
        );
        usdc.forceApprove(address(arbitrator), 0);

        edge.arbitrationId = arbitrationId;
        edge.bondsInArbitrator = usdc.balanceOf(address(this)) < balBefore;
        if (edge.bondsInArbitrator) {
            edge.proposalBondLocked = 0;
        }

        emit EdgeChallenged(edgeId, msg.sender, witnessHash, arbitrationId);
    }

    function freezeEdge(bytes32 edgeId, bytes32 witnessHash) external nonReentrant returns (bytes32 arbitrationId) {
        Edge storage edge = edges[edgeId];
        if (edge.state != EdgeState.ACTIVE) revert InvalidState();

        uint256 bond = arbitrator.bondAmount();
        usdc.safeTransferFrom(msg.sender, address(this), bond);

        edge.state = EdgeState.FROZEN;
        edge.challenger = msg.sender;
        edge.witnessHash = witnessHash;

        uint256 balBefore = usdc.balanceOf(address(this));
        usdc.forceApprove(address(arbitrator), bond * 2);
        arbitrationId = arbitrator.requestArbitration(
            edgeId, edge.conditionIdA, edge.conditionIdB, witnessHash, edge.proposer, msg.sender
        );
        usdc.forceApprove(address(arbitrator), 0);

        edge.arbitrationId = arbitrationId;
        edge.bondsInArbitrator = usdc.balanceOf(address(this)) < balBefore;
        if (edge.bondsInArbitrator) {
            edge.proposalBondLocked = 0;
        }

        emit EdgeFrozen(edgeId, msg.sender, witnessHash);
    }

    function resolveChallenge(bytes32 edgeId) external nonReentrant {
        Edge storage edge = edges[edgeId];
        if (edge.state != EdgeState.CHALLENGED && edge.state != EdgeState.FROZEN) revert InvalidState();

        (bool settled, bool challengerWon) = arbitrator.getArbitrationResult(edge.arbitrationId);
        if (!settled) revert ArbitrationNotSettled();

        uint256 bond = arbitrator.bondAmount();
        bool wasFrozen = edge.state == EdgeState.FROZEN;
        address challenger = edge.challenger;

        if (challengerWon) {
            edge.state = wasFrozen ? EdgeState.CLOSED : EdgeState.REJECTED;
            uint256 paid = 0;
            if (!edge.bondsInArbitrator) {
                paid = bond * 2;
                edge.proposalBondLocked = 0;
                usdc.safeTransfer(challenger, paid);
            }
            emit EdgeRejected(edgeId, challenger, paid);
        } else {
            edge.state = wasFrozen ? EdgeState.ACTIVE : EdgeState.PROPOSED;
            if (!edge.bondsInArbitrator) {
                // Proposer keeps their bond locked until settlement and wins the challenger's bond now
                usdc.safeTransfer(edge.proposer, bond);
            }
        }
    }

    function activateEdge(
        bytes32 edgeId,
        uint256 maxCapacityUsdc,
        ClobQuote calldata quote,
        bytes calldata signature
    ) external nonReentrant {
        Edge storage edge = edges[edgeId];
        if (edge.state != EdgeState.PROPOSED) revert InvalidState();
        if (msg.sender != edge.proposer) revert OnlyProposer();
        if (block.timestamp < edge.warmupEnd) revert BeforeWarmupEnd();
        if (quote.edgeId != edgeId) revert WrongEdgeId();
        if (block.timestamp < quote.observedAt || block.timestamp - quote.observedAt > MAX_QUOTE_AGE) {
            revert StaleQuote();
        }

        bytes32 structHash =
            keccak256(abi.encode(CLOB_QUOTE_TYPEHASH, quote.edgeId, quote.askYesB, quote.askNoA, quote.observedAt));
        address recovered = ECDSA.recover(_hashTypedDataV4(structHash), signature);
        if (recovered != quoteSigner) revert WrongSigner();

        if (quote.askYesB + quote.askNoA < MIN_ACTIVATION_QUOTE) revert PairPricedAsBroken();

        uint256 maxAllowedCap = (creditVault.juniorAssets() * maxEdgeCapBpsOfJunior) / 10_000;
        if (maxCapacityUsdc == 0 || maxCapacityUsdc > maxAllowedCap) revert CapAboveJunior();

        edge.maxCapacityUsdc = maxCapacityUsdc;
        edge.state = EdgeState.ACTIVE;

        emit EdgeActivated(edgeId, maxCapacityUsdc, quote.askYesB, quote.askNoA);
    }

    function expireEdge(bytes32 edgeId) external nonReentrant {
        Edge storage edge = edges[edgeId];
        if (edge.state != EdgeState.PROPOSED) revert InvalidState();
        if (!adapter.isResolved(edge.conditionIdA) && !adapter.isResolved(edge.conditionIdB)) {
            revert NeitherLegResolved();
        }
        edge.state = EdgeState.REJECTED;
        uint256 refund = edge.proposalBondLocked;
        edge.proposalBondLocked = 0;
        if (refund > 0) {
            usdc.safeTransfer(edge.proposer, refund);
        }
        emit EdgeRejected(edgeId, address(0), 0);
    }

    function markSettled(bytes32 edgeId) external nonReentrant {
        if (msg.sender != vault) revert OnlyVault();
        Edge storage edge = edges[edgeId];
        if (edge.state != EdgeState.ACTIVE && edge.state != EdgeState.FROZEN && edge.state != EdgeState.CLOSED) {
            revert InvalidState();
        }
        edge.state = EdgeState.SETTLED;
        uint256 refund = edge.proposalBondLocked;
        edge.proposalBondLocked = 0;
        if (refund > 0) {
            usdc.safeTransfer(edge.proposer, refund);
        }
        emit EdgeSettled(edgeId);
    }
}
