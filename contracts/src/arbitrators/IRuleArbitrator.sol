// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title IRuleArbitrator
/// @notice Pluggable ex-ante rule arbitration interface (UmaOov3Arbitrator for production, FastChallengeArbitrator for demo sandbox).
interface IRuleArbitrator {
    function bondAmount() external view returns (uint256);

    function requestArbitration(
        bytes32 edgeId,
        bytes32 conditionIdA,
        bytes32 conditionIdB,
        bytes32 witnessHash,
        address proposer,
        address challenger
    ) external returns (bytes32 arbitrationId);

    function getArbitrationResult(bytes32 arbitrationId) external view returns (bool settled, bool challengerWon);
}
