// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ERC1155Holder} from "@openzeppelin/contracts/token/ERC1155/utils/ERC1155Holder.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IPositionAdapter} from "./IPositionAdapter.sol";

interface IConditionalTokens {
    function safeTransferFrom(address from, address to, uint256 id, uint256 value, bytes calldata data) external;
    function balanceOf(address owner, uint256 id) external view returns (uint256);
    function getCollectionId(bytes32 parentCollectionId, bytes32 conditionId, uint256 indexSet)
        external
        view
        returns (bytes32);
    function getPositionId(address collateralToken, bytes32 collectionId) external view returns (uint256);
    function getOutcomeSlotCount(bytes32 conditionId) external view returns (uint256);
    function payoutDenominator(bytes32 conditionId) external view returns (uint256);
    function payoutNumerators(bytes32 conditionId, uint256 index) external view returns (uint256);
    function redeemPositions(
        address collateralToken,
        bytes32 parentCollectionId,
        bytes32 conditionId,
        uint256[] calldata indexSets
    ) external;
}

/// @title LegacyCtfAdapter
/// @notice Virtualized redemption ledger for Polymarket V1 Gnosis ConditionalTokens (USDC.e collateral).
///         Solves CTF's global redeemPositions burn across multiple edges sharing a conditionId,
///         and derives per-share payouts strictly from payoutNumerators so donated shares cannot skew accounting.
contract LegacyCtfAdapter is IPositionAdapter, ERC1155Holder, ReentrancyGuard {
    using SafeERC20 for IERC20;

    error OnlyVault();
    error NotResolved();
    error InsufficientRedemption(uint256 actual, uint256 expected);
    error InsufficientTrackedShares();
    error VaultAlreadySet();
    error ZeroAddress();

    uint256 public constant SHARE_PRECISION = 1e6;

    IConditionalTokens public immutable ctf;
    IERC20 public immutable usdc;
    address public vault;
    address public immutable deployer;

    mapping(bytes32 => bool) public override isRedeemed;
    mapping(uint256 => uint256) public override payoutPerShare; // 1e6-scaled USDC.e per 1e6 shares
    mapping(uint256 => uint256) public override trackedShares;

    event ConditionRedeemed(
        bytes32 indexed conditionId, uint256 yesPayoutPerShare, uint256 noPayoutPerShare, uint256 donatedSurplus
    );

    modifier onlyVault() {
        if (msg.sender != vault) revert OnlyVault();
        _;
    }

    constructor(address ctf_, address usdc_) {
        if (ctf_ == address(0) || usdc_ == address(0)) revert ZeroAddress();
        ctf = IConditionalTokens(ctf_);
        usdc = IERC20(usdc_);
        deployer = msg.sender;
    }

    function setVault(address vault_) external {
        if (msg.sender != deployer) revert OnlyVault();
        if (vault != address(0)) revert VaultAlreadySet();
        if (vault_ == address(0)) revert ZeroAddress();
        vault = vault_;
    }

    function collateral() external view override returns (address) {
        return address(usdc);
    }

    function isValidBinaryCondition(bytes32 conditionId) external view override returns (bool) {
        return ctf.getOutcomeSlotCount(conditionId) == 2;
    }

    function isResolved(bytes32 conditionId) external view override returns (bool) {
        return ctf.payoutDenominator(conditionId) > 0;
    }

    function getPositionIds(bytes32 conditionId) public view override returns (uint256 yesPosId, uint256 noPosId) {
        bytes32 yesColl = ctf.getCollectionId(bytes32(0), conditionId, 1);
        bytes32 noColl = ctf.getCollectionId(bytes32(0), conditionId, 2);
        yesPosId = ctf.getPositionId(address(usdc), yesColl);
        noPosId = ctf.getPositionId(address(usdc), noColl);
    }

    function getPayoutNumerators(bytes32 conditionId)
        public
        view
        override
        returns (uint256 yesNum, uint256 noNum, uint256 denom)
    {
        denom = ctf.payoutDenominator(conditionId);
        if (denom > 0) {
            yesNum = ctf.payoutNumerators(conditionId, 0);
            noNum = ctf.payoutNumerators(conditionId, 1);
        }
    }

    function recordDeposit(bytes32, uint256 positionId, uint256 amount) external override onlyVault {
        trackedShares[positionId] += amount;
    }

    /// @notice Redeems the entire CTF balance for `conditionId` once, caches payoutPerShare from payoutNumerators,
    ///         and returns any surplus USDC.e from unsolicited token donations to the caller (vault -> Junior tranche).
    function redeemAndCache(bytes32 conditionId) external override nonReentrant returns (uint256 donatedSurplus) {
        if (isRedeemed[conditionId]) return 0;

        uint256 denom = ctf.payoutDenominator(conditionId);
        if (denom == 0) revert NotResolved();

        uint256 yesNum = ctf.payoutNumerators(conditionId, 0);
        uint256 noNum = ctf.payoutNumerators(conditionId, 1);
        (uint256 yesPosId, uint256 noPosId) = getPositionIds(conditionId);

        uint256 yesPps = (SHARE_PRECISION * yesNum) / denom;
        uint256 noPps = (SHARE_PRECISION * noNum) / denom;
        payoutPerShare[yesPosId] = yesPps;
        payoutPerShare[noPosId] = noPps;

        uint256 expectedYes = (trackedShares[yesPosId] * yesNum) / denom;
        uint256 expectedNo = (trackedShares[noPosId] * noNum) / denom;
        uint256 expectedTotal = expectedYes + expectedNo;

        isRedeemed[conditionId] = true;

        uint256 balBefore = usdc.balanceOf(address(this));
        uint256[] memory indexSets = new uint256[](2);
        indexSets[0] = 1;
        indexSets[1] = 2;
        ctf.redeemPositions(address(usdc), bytes32(0), conditionId, indexSets);
        uint256 received = usdc.balanceOf(address(this)) - balBefore;

        if (received < expectedTotal) revert InsufficientRedemption(received, expectedTotal);

        donatedSurplus = received - expectedTotal;
        if (donatedSurplus > 0 && vault != address(0)) {
            usdc.safeTransfer(vault, donatedSurplus);
        }

        emit ConditionRedeemed(conditionId, yesPps, noPps, donatedSurplus);
    }

    /// @notice Releases raw ERC-1155 shares if not yet redeemed, or pays cached USDC.e if already redeemed.
    function withdrawOrPayCash(bytes32 conditionId, uint256 positionId, uint256 amount, address to)
        external
        override
        onlyVault
        nonReentrant
        returns (uint256 usdcPaid)
    {
        uint256 tracked = trackedShares[positionId];
        if (tracked < amount) revert InsufficientTrackedShares();
        trackedShares[positionId] = tracked - amount;

        if (isRedeemed[conditionId]) {
            (uint256 yesPosId,) = getPositionIds(conditionId);
            uint256 slot = positionId == yesPosId ? 0 : 1;
            uint256 num = ctf.payoutNumerators(conditionId, slot);
            uint256 denom = ctf.payoutDenominator(conditionId);
            usdcPaid = (amount * num) / denom;
            if (usdcPaid > 0) {
                usdc.safeTransfer(to, usdcPaid);
            }
        } else {
            ctf.safeTransferFrom(address(this), to, positionId, amount, "");
        }
    }
}
