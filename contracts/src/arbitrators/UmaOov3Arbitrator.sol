// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IRuleArbitrator} from "./IRuleArbitrator.sol";

interface IOptimisticOracleV3 {
    function getMinimumBond(address currency) external view returns (uint256);
    function defaultLiveness() external view returns (uint64);

    function assertTruth(
        bytes memory claim,
        address asserter,
        address callbackRecipient,
        address escalationManager,
        uint64 liveness,
        IERC20 currency,
        uint256 bond,
        bytes32 identifier,
        bytes32 domainId
    ) external returns (bytes32);

    function disputeAssertion(bytes32 assertionId, address disputer) external;
    function settleAssertion(bytes32 assertionId) external;
}

/// @title UmaOov3Arbitrator
/// @notice Production ex-ante rule arbitrator targeting Polygon OptimisticOracleV3 (0x5953...).
///         Uses ASSERT_TRUTH2 (ASSERT_TRUTH is deprecated on Polygon), non-reverting callbacks,
///         and a pull-based bond payout ledger so a blacklisted USDC.e address cannot freeze settlement.
contract UmaOov3Arbitrator is IRuleArbitrator {
    using SafeERC20 for IERC20;

    error OnlyRegistry();
    error ZeroAddress();
    error NothingToClaim();

    bytes32 public constant ASSERT_TRUTH2 = bytes32("ASSERT_TRUTH2");

    struct AssertionState {
        address proposer;
        address challenger;
        uint256 bond;
        bool settled;
        bool challengerWon;
    }

    IOptimisticOracleV3 public immutable oov3;
    IERC20 public immutable usdc;
    uint256 public immutable override bondAmount;
    address public registry;
    address public immutable deployer;
    uint256 public claimCounter;

    mapping(bytes32 => AssertionState) public assertions;
    mapping(address => uint256) public claimableBonds;
    uint256 public totalClaimable;

    event Oov3DisputeStarted(bytes32 indexed assertionId, bytes32 indexed edgeId, bytes32 witnessHash);
    event Oov3Resolved(bytes32 indexed assertionId, bool assertedTruthfully, bool challengerWon);
    event BondClaimed(address indexed recipient, uint256 amount);

    modifier onlyRegistry() {
        if (msg.sender != registry) revert OnlyRegistry();
        _;
    }

    constructor(address oov3_, address usdc_, uint256 bondAmount_) {
        if (oov3_ == address(0) || usdc_ == address(0)) revert ZeroAddress();
        oov3 = IOptimisticOracleV3(oov3_);
        usdc = IERC20(usdc_);
        bondAmount = bondAmount_;
        deployer = msg.sender;
    }

    function setRegistry(address registry_) external {
        if (msg.sender != deployer || registry != address(0)) revert OnlyRegistry();
        if (registry_ == address(0)) revert ZeroAddress();
        registry = registry_;
    }

    /// @notice Pulls both bonds from the registry, asserts the implication on OOv3, and immediately disputes it
    ///         so the DVM adjudicates the ex-ante rule witness.
    function requestArbitration(
        bytes32 edgeId,
        bytes32 conditionIdA,
        bytes32 conditionIdB,
        bytes32 witnessHash,
        address proposer,
        address challenger
    ) external override onlyRegistry returns (bytes32 assertionId) {
        // Pull both bonds (proposer + challenger) from registry into this arbitrator
        usdc.safeTransferFrom(msg.sender, address(this), bondAmount * 2);
        usdc.forceApprove(address(oov3), bondAmount * 2);

        bytes memory claim = abi.encodePacked(
            "PolyStrip A=>B implication check #",
            ++claimCounter,
            " edge:",
            edgeId,
            " A:",
            conditionIdA,
            " B:",
            conditionIdB,
            " witness:",
            witnessHash
        );

        // This contract acts as both asserter and disputer so OOv3 pays net bond back here (pull pattern)
        assertionId = oov3.assertTruth(
            claim,
            address(this),
            address(this),
            address(0),
            oov3.defaultLiveness(),
            usdc,
            bondAmount,
            ASSERT_TRUTH2,
            bytes32(0)
        );

        assertions[assertionId] = AssertionState({
            proposer: proposer,
            challenger: challenger,
            bond: bondAmount,
            settled: false,
            challengerWon: false
        });

        oov3.disputeAssertion(assertionId, address(this));
        emit Oov3DisputeStarted(assertionId, edgeId, witnessHash);
    }

    /// @notice Non-reverting callback required by OOv3.
    function assertionDisputedCallback(bytes32) external {}

    /// @notice Non-reverting callback invoked by OOv3 when DVM settles. Records result and credits winner's pull balance.
    function assertionResolvedCallback(bytes32 assertionId, bool assertedTruthfully) external {
        if (msg.sender != address(oov3)) return;
        AssertionState storage st = assertions[assertionId];
        if (st.proposer == address(0) || st.settled) return;

        st.settled = true;
        // If assertion ("A => B holds") is FALSE, challenger proved the trap and won.
        st.challengerWon = !assertedTruthfully;

        // OOv3 returns exact net bond (2*bond - burnedFinalFee) to this contract.
        // Subtract existing totalClaimable so concurrent disputes never steal earlier unclaimed payouts.
        uint256 bal = usdc.balanceOf(address(this));
        uint256 payout = bal > totalClaimable ? bal - totalClaimable : 0;
        address winner = st.challengerWon ? st.challenger : st.proposer;
        claimableBonds[winner] += payout;
        totalClaimable += payout;

        emit Oov3Resolved(assertionId, assertedTruthfully, st.challengerWon);
    }

    function claimBond() external {
        uint256 amt = claimableBonds[msg.sender];
        if (amt == 0) revert NothingToClaim();
        claimableBonds[msg.sender] = 0;
        totalClaimable -= amt;
        usdc.safeTransfer(msg.sender, amt);
        emit BondClaimed(msg.sender, amt);
    }

    function getArbitrationResult(bytes32 arbitrationId)
        external
        view
        override
        returns (bool settled, bool challengerWon)
    {
        AssertionState storage st = assertions[arbitrationId];
        return (st.settled, st.challengerWon);
    }
}
