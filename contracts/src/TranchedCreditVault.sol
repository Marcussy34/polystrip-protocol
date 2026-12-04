// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title TrancheToken
/// @notice ERC-4626 tranche share token (sPolyUSDC Senior or jPolyUSDC Junior) with _decimalsOffset() = 6
///         (12-decimal shares) for first-depositor inflation protection. Delegates all cash custody to TranchedCreditVault.
contract TrancheToken is ERC4626 {
    using SafeERC20 for IERC20;

    TranchedCreditVault public immutable creditVault;
    bool public immutable isSenior;

    constructor(IERC20 asset_, string memory name_, string memory symbol_, TranchedCreditVault creditVault_, bool isSenior_)
        ERC20(name_, symbol_)
        ERC4626(asset_)
    {
        creditVault = creditVault_;
        isSenior = isSenior_;
    }

    function _decimalsOffset() internal pure override returns (uint8) {
        return 6;
    }

    function totalAssets() public view override returns (uint256) {
        return isSenior ? creditVault.seniorAssets() : creditVault.juniorAssets();
    }

    function maxDeposit(address) public view override returns (uint256) {
        if (creditVault.paused()) return 0;
        uint256 cap = creditVault.depositCap();
        uint256 current = creditVault.seniorAssets() + creditVault.juniorAssets();
        return current >= cap ? 0 : cap - current;
    }

    function maxMint(address receiver) public view override returns (uint256) {
        return convertToShares(maxDeposit(receiver));
    }

    function maxWithdraw(address owner) public view override returns (uint256) {
        uint256 owned = convertToAssets(balanceOf(owner));
        uint256 idle = creditVault.idleUsdc();
        uint256 capped = owned < idle ? owned : idle;
        if (!isSenior) {
            uint256 maxJun = creditVault.maxJuniorWithdrawable();
            if (capped > maxJun) capped = maxJun;
        }
        return capped;
    }

    function maxRedeem(address owner) public view override returns (uint256) {
        return convertToShares(maxWithdraw(owner));
    }

    function _deposit(address caller, address receiver, uint256 assets, uint256 shares) internal override {
        IERC20(asset()).safeTransferFrom(caller, address(creditVault), assets);
        creditVault.onTrancheDeposit(isSenior, assets);
        _mint(receiver, shares);
        emit Deposit(caller, receiver, assets, shares);
    }

    function _withdraw(address caller, address receiver, address owner, uint256 assets, uint256 shares)
        internal
        override
    {
        if (caller != owner) {
            _spendAllowance(owner, caller, shares);
        }
        _burn(owner, shares);
        creditVault.onTrancheWithdraw(isSenior, assets, receiver);
        emit Withdraw(caller, receiver, owner, assets, shares);
    }
}

/// @title TranchedCreditVault
/// @notice Pooled USDC.e credit vault backing PolyStrip pFloor advances with Senior (sPolyUSDC) and Junior (jPolyUSDC) tranches.
///         Cost-basis accounting, 70/20/10 revenue split, Junior-first loss waterfall, and utilization() view for Uniswap v4 hook.
contract TranchedCreditVault is Ownable, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    error OnlyPolyStripVault();
    error OnlyTrancheToken();
    error DepositCapExceeded();
    error JuniorCoverageTooLow();
    error UtilizationTooHigh();
    error InsufficientIdleCash();
    error NothingToClaim();
    error ZeroAddress();
    error VaultAlreadySet();

    IERC20 public immutable usdc;
    TrancheToken public immutable sPolyUSDC;
    TrancheToken public immutable jPolyUSDC;

    address public polyStripVault;

    uint256 public depositCap;
    uint256 public minJuniorBps; // e.g. 1_000 (10%)
    uint256 public maxUtilizationBps; // e.g. 8_500 (85%)

    uint256 public seniorAssets;
    uint256 public juniorAssets;
    uint256 public totalOutstandingAdvance;
    uint256 public totalOutstandingPar;
    uint256 public totalProposerFeesOwed;

    mapping(address => uint256) public proposerFeesOwed;

    event FundedAdvance(uint256 parAmount, uint256 advanceUsdc, address recipient);
    event RepaidAdvance(
        uint256 parAmount,
        uint256 advanceCost,
        uint256 cashReceived,
        uint256 juniorShortfall,
        address indexed proposer
    );
    event ProposerFeesClaimed(address indexed proposer, uint256 amount);
    event DepositCapUpdated(uint256 newCap);

    modifier onlyPolyStripVault() {
        if (msg.sender != polyStripVault) revert OnlyPolyStripVault();
        _;
    }

    constructor(address usdc_, uint256 depositCap_, uint256 minJuniorBps_, uint256 maxUtilizationBps_)
        Ownable(msg.sender)
    {
        if (usdc_ == address(0)) revert ZeroAddress();
        usdc = IERC20(usdc_);
        depositCap = depositCap_;
        minJuniorBps = minJuniorBps_;
        maxUtilizationBps = maxUtilizationBps_;

        sPolyUSDC = new TrancheToken(usdc, "PolyStrip Senior USDC", "sPolyUSDC", this, true);
        jPolyUSDC = new TrancheToken(usdc, "PolyStrip Junior USDC", "jPolyUSDC", this, false);
    }

    function setPolyStripVault(address vault_) external onlyOwner {
        if (polyStripVault != address(0)) revert VaultAlreadySet();
        if (vault_ == address(0)) revert ZeroAddress();
        polyStripVault = vault_;
    }

    function setDepositCap(uint256 newCap) external onlyOwner {
        depositCap = newCap;
        emit DepositCapUpdated(newCap);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function totalAssets() public view returns (uint256) {
        return seniorAssets + juniorAssets;
    }

    /// @notice Idle USDC.e available for withdrawals and new advances (excludes proposer fees owed).
    function idleUsdc() public view returns (uint256) {
        uint256 bal = usdc.balanceOf(address(this));
        return bal > totalProposerFeesOwed ? bal - totalProposerFeesOwed : 0;
    }

    /// @notice Vault utilization in basis points (0..10_000), read by Uniswap v4 UtilizationFeeHook.
    function utilization() external view returns (uint256) {
        uint256 tot = totalAssets();
        if (tot == 0) return 0;
        uint256 u = (totalOutstandingAdvance * 10_000) / tot;
        return u > 10_000 ? 10_000 : u;
    }

    function maxJuniorWithdrawable() public view returns (uint256) {
        uint256 minRequired = (minJuniorBps * totalOutstandingPar + 9_999) / 10_000;
        return juniorAssets > minRequired ? juniorAssets - minRequired : 0;
    }

    function onTrancheDeposit(bool isSenior, uint256 assets) external whenNotPaused {
        if (msg.sender != address(sPolyUSDC) && msg.sender != address(jPolyUSDC)) revert OnlyTrancheToken();
        if (seniorAssets + juniorAssets + assets > depositCap) revert DepositCapExceeded();
        if (isSenior) {
            seniorAssets += assets;
        } else {
            juniorAssets += assets;
        }
    }

    /// @notice Withdrawals are NEVER blocked by pause (ADM-1 / INV-10).
    function onTrancheWithdraw(bool isSenior, uint256 assets, address receiver) external nonReentrant {
        if (msg.sender != address(sPolyUSDC) && msg.sender != address(jPolyUSDC)) revert OnlyTrancheToken();
        if (assets > idleUsdc()) revert InsufficientIdleCash();

        if (isSenior) {
            seniorAssets -= assets;
        } else {
            uint256 newJunior = juniorAssets - assets;
            if (newJunior * 10_000 < minJuniorBps * totalOutstandingPar) revert JuniorCoverageTooLow();
            juniorAssets = newJunior;
        }
        usdc.safeTransfer(receiver, assets);
    }

    /// @notice Funds a trader's pFloor advance atomically inside PolyStripVault.strip().
    function fundAdvance(uint256 parAmount, uint256 advanceUsdc, address recipient)
        external
        onlyPolyStripVault
        whenNotPaused
        nonReentrant
    {
        uint256 newPar = totalOutstandingPar + parAmount;
        if (juniorAssets * 10_000 < minJuniorBps * newPar) revert JuniorCoverageTooLow();

        uint256 newAdvance = totalOutstandingAdvance + advanceUsdc;
        if (newAdvance > (maxUtilizationBps * totalAssets()) / 10_000) revert UtilizationTooHigh();
        if (advanceUsdc > idleUsdc()) revert InsufficientIdleCash();

        totalOutstandingPar = newPar;
        totalOutstandingAdvance = newAdvance;
        usdc.safeTransfer(recipient, advanceUsdc);

        emit FundedAdvance(parAmount, advanceUsdc, recipient);
    }

    /// @notice Books repayment from recombine(), sweepEarlyResolution(), or settleEdge() with 70/20/10 split or Junior-first loss waterfall.
    function recordRepayment(
        uint256 parAmount,
        uint256 advanceCost,
        uint256 cashReceived,
        uint256 juniorShortfall,
        address proposer
    ) external onlyPolyStripVault nonReentrant {
        totalOutstandingPar -= parAmount;
        totalOutstandingAdvance -= advanceCost;

        if (juniorShortfall == 0) {
            // Full par received: cashReceived == parAmount, revenue = parAmount - advanceCost
            uint256 revenue = cashReceived > advanceCost ? cashReceived - advanceCost : 0;
            if (revenue > 0) {
                uint256 proposerShare = (revenue * 10) / 100;
                uint256 juniorShare = (revenue * 20) / 100;
                uint256 seniorShare = revenue - proposerShare - juniorShare;

                proposerFeesOwed[proposer] += proposerShare;
                totalProposerFeesOwed += proposerShare;
                juniorAssets += juniorShare;
                seniorAssets += seniorShare;
            }
        } else {
            // Loss waterfall: Junior absorbs shortfall first, Senior only after Junior hits 0.
            // Any positive revenue on a shortfall edge goes 100% to Senior (PRD Section 3.5).
            uint256 revenue = parAmount > advanceCost ? parAmount - advanceCost : 0;
            if (revenue > 0) {
                seniorAssets += revenue;
            }
            uint256 juniorLoss = juniorAssets < juniorShortfall ? juniorAssets : juniorShortfall;
            juniorAssets -= juniorLoss;
            uint256 seniorLoss = juniorShortfall - juniorLoss;
            if (seniorLoss > 0) {
                seniorAssets = seniorAssets > seniorLoss ? seniorAssets - seniorLoss : 0;
            }
        }

        emit RepaidAdvance(parAmount, advanceCost, cashReceived, juniorShortfall, proposer);
    }

    /// @notice Routes unsolicited ERC-1155 donation surplus from LegacyCtfAdapter to Junior Tranche.
    function creditDonatedSurplus(uint256 amount) external onlyPolyStripVault {
        if (amount > 0) {
            juniorAssets += amount;
        }
    }

    function claimProposerFees() external nonReentrant {
        uint256 amt = proposerFeesOwed[msg.sender];
        if (amt == 0) revert NothingToClaim();
        proposerFeesOwed[msg.sender] = 0;
        totalProposerFeesOwed -= amt;
        usdc.safeTransfer(msg.sender, amt);
        emit ProposerFeesClaimed(msg.sender, amt);
    }
}
