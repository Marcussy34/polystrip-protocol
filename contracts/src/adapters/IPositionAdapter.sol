// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title IPositionAdapter
/// @notice Isolates Polymarket position-token ledger plumbing (V1 Gnosis CTF today, V2 PositionManager post-hackathon).
interface IPositionAdapter {
    function collateral() external view returns (address);
    function isValidBinaryCondition(bytes32 conditionId) external view returns (bool);
    function isResolved(bytes32 conditionId) external view returns (bool);
    function isRedeemed(bytes32 conditionId) external view returns (bool);
    function getPositionIds(bytes32 conditionId) external view returns (uint256 yesPosId, uint256 noPosId);
    function getPayoutNumerators(bytes32 conditionId) external view returns (uint256 yesNum, uint256 noNum, uint256 denom);
    function payoutPerShare(uint256 positionId) external view returns (uint256);
    function trackedShares(uint256 positionId) external view returns (uint256);

    function recordDeposit(bytes32 conditionId, uint256 positionId, uint256 amount) external;
    function withdrawOrPayCash(bytes32 conditionId, uint256 positionId, uint256 amount, address to)
        external
        returns (uint256 usdcPaid);
    function redeemAndCache(bytes32 conditionId) external returns (uint256 donatedSurplus);
}
