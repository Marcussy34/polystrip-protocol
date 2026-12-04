// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ERC1155Holder} from "@openzeppelin/contracts/token/ERC1155/utils/ERC1155Holder.sol";
import {IPositionAdapter} from "./adapters/IPositionAdapter.sol";
import {IConditionalTokens} from "./adapters/LegacyCtfAdapter.sol";
import {ImplicationRegistry} from "./ImplicationRegistry.sol";
import {TranchedCreditVault} from "./TranchedCreditVault.sol";
import {PSpreadToken} from "./tokens/PSpreadToken.sol";

/// @title PolyStripVault
/// @notice Core cash-stripping vault: strips verified Polymarket V1 implication pairs (1 YES(B) + 1 NO(A))
///         into internal pFloor (bought atomically by TranchedCreditVault) + ERC-20 pSpread (pure range upside).
contract PolyStripVault is Ownable, Pausable, ReentrancyGuard, ERC1155Holder {
    using SafeERC20 for IERC20;

    struct EdgeVaultState {
        PSpreadToken spreadToken;
        uint256 outstandingPar;
        uint256 outstandingAdvance;
        uint256 sweptUsdc;
        uint256 spreadPayoutPerShare; // 1e6-scaled USDC.e per 1e6 pSpread
        bool earlyFloorRepaid;
        bool settled;
        bool legASwept;
        bool legBSwept;
    }

    error EdgeNotActive();
    error EdgeMatured();
    error LegAlreadyResolved();
    error BelowMinStrip();
    error EdgeCapExceeded();
    error AdvanceBelowMin();
    error ZeroAmount();
    error NotSettled();
    error AlreadySettled();
    error NotResolved();
    error NothingToSweep();
    error InvalidParams();
    error ZeroAddress();

    uint256 public constant SHARE_PRECISION = 1e6;
    uint256 public constant MAX_R_ANNUAL = 5e17; // 50%
    uint256 public constant MAX_FEE_BPS = 100; // 1%

    IERC20 public immutable usdc;
    IConditionalTokens public immutable ctf;
    IPositionAdapter public immutable adapter;
    ImplicationRegistry public immutable registry;
    TranchedCreditVault public immutable creditVault;

    uint256 public rAnnual; // 1e18-scaled, default 1e17 (10%)
    uint256 public feeBps; // default 25 (0.25%)
    uint256 public minStrip; // default 5e6 (5 shares)

    mapping(bytes32 => EdgeVaultState) public edgeStates;
    uint256 public unclaimedSpreadPayouts;

    event Stripped(
        bytes32 indexed edgeId,
        address indexed trader,
        uint256 amount,
        uint256 advanceUsdc,
        uint256 discount,
        uint256 feeUsdc
    );
    event Recombined(bytes32 indexed edgeId, address indexed payer, address indexed receiver, uint256 amount);
    event EarlySwept(bytes32 indexed edgeId, bytes32 indexed conditionId, uint256 usdcRedeemed);
    event Settled(
        bytes32 indexed edgeId,
        uint256 pRealized,
        uint256 seniorPayout,
        uint256 juniorShortfall,
        uint256 spreadPayout
    );
    event SpreadClaimed(bytes32 indexed edgeId, address indexed holder, uint256 amount, uint256 usdcOut);

    constructor(
        address usdc_,
        address ctf_,
        address adapter_,
        address registry_,
        address creditVault_,
        uint256 rAnnual_,
        uint256 feeBps_,
        uint256 minStrip_
    ) Ownable(msg.sender) {
        if (
            usdc_ == address(0) || ctf_ == address(0) || adapter_ == address(0) || registry_ == address(0)
                || creditVault_ == address(0)
        ) revert ZeroAddress();
        if (rAnnual_ > MAX_R_ANNUAL || feeBps_ > MAX_FEE_BPS) revert InvalidParams();

        usdc = IERC20(usdc_);
        ctf = IConditionalTokens(ctf_);
        adapter = IPositionAdapter(adapter_);
        registry = ImplicationRegistry(registry_);
        creditVault = TranchedCreditVault(creditVault_);
        rAnnual = rAnnual_;
        feeBps = feeBps_;
        minStrip = minStrip_;
    }

    function setParams(uint256 rAnnual_, uint256 feeBps_) external onlyOwner {
        if (rAnnual_ > MAX_R_ANNUAL || feeBps_ > MAX_FEE_BPS) revert InvalidParams();
        rAnnual = rAnnual_;
        feeBps = feeBps_;
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    /// @notice Exact deterministic pricing formula from PRD Section 3.4 (all rounding against the trader).
    function previewStrip(bytes32 edgeId, uint256 amount)
        public
        view
        returns (uint256 advanceUsdc, uint256 discount, uint256 feeUsdc)
    {
        ImplicationRegistry.Edge memory edge = registry.getEdge(edgeId);
        if (block.timestamp >= edge.tMax) revert EdgeMatured();
        uint256 dt = uint256(edge.tMax) - block.timestamp;
        discount = Math.mulDiv(amount, rAnnual * dt, 365 days * 1e18, Math.Rounding.Ceil);
        feeUsdc = Math.mulDiv(amount, feeBps, 10_000, Math.Rounding.Ceil);
        advanceUsdc = amount - discount - feeUsdc;
    }

    function getSpreadToken(bytes32 edgeId) external view returns (address) {
        return address(edgeStates[edgeId].spreadToken);
    }

    function strip(bytes32 edgeId, uint256 amount, uint256 minUsdcOut)
        external
        whenNotPaused
        nonReentrant
        returns (uint256 advanceUsdc)
    {
        ImplicationRegistry.Edge memory edge = registry.getEdge(edgeId);
        if (edge.state != ImplicationRegistry.EdgeState.ACTIVE) revert EdgeNotActive();
        if (block.timestamp >= edge.tMax) revert EdgeMatured();
        if (adapter.isResolved(edge.conditionIdA) || adapter.isResolved(edge.conditionIdB)) {
            revert LegAlreadyResolved();
        }
        if (amount < minStrip) revert BelowMinStrip();

        EdgeVaultState storage st = edgeStates[edgeId];
        if (st.outstandingPar + amount > edge.maxCapacityUsdc) revert EdgeCapExceeded();

        uint256 discount;
        uint256 feeUsdc;
        (advanceUsdc, discount, feeUsdc) = previewStrip(edgeId, amount);
        if (advanceUsdc < minUsdcOut) revert AdvanceBelowMin();

        if (address(st.spreadToken) == address(0)) {
            st.spreadToken = new PSpreadToken("PolyStrip Spread", "pSpread", address(this), edgeId);
        }

        // Pull 1 YES(B) + 1 NO(A) directly from trader into the position adapter
        (, uint256 posNoA) = adapter.getPositionIds(edge.conditionIdA);
        (uint256 posYesB,) = adapter.getPositionIds(edge.conditionIdB);

        st.outstandingPar += amount;
        st.outstandingAdvance += advanceUsdc;

        ctf.safeTransferFrom(msg.sender, address(adapter), posYesB, amount, "");
        ctf.safeTransferFrom(msg.sender, address(adapter), posNoA, amount, "");
        adapter.recordDeposit(edge.conditionIdB, posYesB, amount);
        adapter.recordDeposit(edge.conditionIdA, posNoA, amount);

        st.spreadToken.mint(msg.sender, amount);
        creditVault.fundAdvance(amount, advanceUsdc, msg.sender);

        emit Stripped(edgeId, msg.sender, amount, advanceUsdc, discount, feeUsdc);
    }

    /// @notice Burns pSpread, repays par to creditVault (no early rebate -> INV-6), and releases raw legs (or cached cash).
    ///         Never blocked by pause, FROZEN, or CLOSED (INV-10).
    function recombine(bytes32 edgeId, uint256 amount, address receiver) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        if (receiver == address(0)) revert ZeroAddress();
        EdgeVaultState storage st = edgeStates[edgeId];
        if (st.settled) revert AlreadySettled();

        ImplicationRegistry.Edge memory edge = registry.getEdge(edgeId);
        uint256 oldPar = st.outstandingPar;
        uint256 proRataAdvance = Math.mulDiv(st.outstandingAdvance, amount, oldPar);
        uint256 proRataSwept = st.sweptUsdc > 0 ? Math.mulDiv(st.sweptUsdc, amount, oldPar) : 0;

        st.outstandingPar = oldPar - amount;
        st.outstandingAdvance -= proRataAdvance;
        if (proRataSwept > 0) {
            st.sweptUsdc -= proRataSwept;
        }

        st.spreadToken.burn(msg.sender, amount);

        if (!st.earlyFloorRepaid) {
            usdc.safeTransferFrom(msg.sender, address(creditVault), amount);
            creditVault.recordRepayment(amount, proRataAdvance, amount, 0, edge.proposer);
        }

        if (proRataSwept > 0) {
            usdc.safeTransfer(receiver, proRataSwept);
        }

        (, uint256 posNoA) = adapter.getPositionIds(edge.conditionIdA);
        (uint256 posYesB,) = adapter.getPositionIds(edge.conditionIdB);

        if (!st.legASwept) {
            adapter.withdrawOrPayCash(edge.conditionIdA, posNoA, amount, receiver);
        }
        if (!st.legBSwept) {
            adapter.withdrawOrPayCash(edge.conditionIdB, posYesB, amount, receiver);
        }

        emit Recombined(edgeId, msg.sender, receiver, amount);
    }

    /// @notice Early resolution sweep (PRD Section 3.4 5-row rule) when one leg resolves before the other.
    function sweepEarlyResolution(bytes32 edgeId) external nonReentrant {
        EdgeVaultState storage st = edgeStates[edgeId];
        if (st.settled || st.outstandingPar == 0) revert NothingToSweep();

        ImplicationRegistry.Edge memory edge = registry.getEdge(edgeId);
        bool resA = adapter.isResolved(edge.conditionIdA);
        bool resB = adapter.isResolved(edge.conditionIdB);
        if (!resA && !resB) revert NothingToSweep();

        uint256 sweptNow = 0;

        if (resA && !st.legASwept) {
            (, uint256 noNumA, uint256 denomA) = adapter.getPayoutNumerators(edge.conditionIdA);
            if (noNumA == 0) revert NothingToSweep(); // A resolved YES -> NO(A) pays $0

            uint256 surplusA = adapter.redeemAndCache(edge.conditionIdA);
            _forwardSurplus(surplusA);

            (, uint256 posNoA) = adapter.getPositionIds(edge.conditionIdA);
            uint256 paidA = adapter.withdrawOrPayCash(edge.conditionIdA, posNoA, st.outstandingPar, address(this));
            st.legASwept = true;
            sweptNow += paidA;
            emit EarlySwept(edgeId, edge.conditionIdA, paidA);

            // If A resolved NO (100% par), repay floor immediately; otherwise hold cash in sweptUsdc
            if (noNumA == denomA && !st.earlyFloorRepaid) {
                st.earlyFloorRepaid = true;
                uint256 adv = st.outstandingAdvance;
                st.outstandingAdvance = 0;
                usdc.safeTransfer(address(creditVault), paidA);
                creditVault.recordRepayment(st.outstandingPar, adv, paidA, 0, edge.proposer);
            } else {
                st.sweptUsdc += paidA;
            }
        } else if (resB && !st.legBSwept) {
            (uint256 yesNumB,, uint256 denomB) = adapter.getPayoutNumerators(edge.conditionIdB);
            if (yesNumB == 0) revert NothingToSweep(); // B resolved NO -> YES(B) pays $0

            uint256 surplusB = adapter.redeemAndCache(edge.conditionIdB);
            _forwardSurplus(surplusB);

            (uint256 posYesB,) = adapter.getPositionIds(edge.conditionIdB);
            uint256 paidB = adapter.withdrawOrPayCash(edge.conditionIdB, posYesB, st.outstandingPar, address(this));
            st.legBSwept = true;
            sweptNow += paidB;
            emit EarlySwept(edgeId, edge.conditionIdB, paidB);

            // If B resolved YES (100% par), repay floor immediately; otherwise hold cash in sweptUsdc
            if (yesNumB == denomB && !st.earlyFloorRepaid) {
                st.earlyFloorRepaid = true;
                uint256 adv = st.outstandingAdvance;
                st.outstandingAdvance = 0;
                usdc.safeTransfer(address(creditVault), paidB);
                creditVault.recordRepayment(st.outstandingPar, adv, paidB, 0, edge.proposer);
            } else {
                st.sweptUsdc += paidB;
            }
        }

        if (sweptNow == 0) revert NothingToSweep();
    }

    /// @notice Final settlement once both conditions resolve onchain. Implements continuous {0, 0.5, 1} payout matrix.
    ///         Never blocked by pause, FROZEN, or CLOSED (INV-10).
    function settleEdge(bytes32 edgeId) external nonReentrant {
        EdgeVaultState storage st = edgeStates[edgeId];
        if (st.settled) revert AlreadySettled();

        ImplicationRegistry.Edge memory edge = registry.getEdge(edgeId);
        if (!adapter.isResolved(edge.conditionIdA) || !adapter.isResolved(edge.conditionIdB)) {
            revert NotResolved();
        }

        uint256 amount = st.outstandingPar;
        st.settled = true;

        if (amount == 0) {
            registry.markSettled(edgeId);
            emit Settled(edgeId, 0, 0, 0, 0);
            return;
        }

        uint256 surplusA = adapter.redeemAndCache(edge.conditionIdA);
        _forwardSurplus(surplusA);
        uint256 surplusB = adapter.redeemAndCache(edge.conditionIdB);
        _forwardSurplus(surplusB);

        (, uint256 posNoA) = adapter.getPositionIds(edge.conditionIdA);
        (uint256 posYesB,) = adapter.getPositionIds(edge.conditionIdB);

        uint256 paidA = st.legASwept ? 0 : adapter.withdrawOrPayCash(edge.conditionIdA, posNoA, amount, address(this));
        uint256 paidB = st.legBSwept ? 0 : adapter.withdrawOrPayCash(edge.conditionIdB, posYesB, amount, address(this));
        st.legASwept = true;
        st.legBSwept = true;

        uint256 pRealized;
        uint256 seniorPayout;
        uint256 juniorShortfall;
        uint256 spreadPayout;

        if (st.earlyFloorRepaid) {
            // Senior floor was already repaid at par during sweepEarlyResolution; all remaining cash is pSpread surplus.
            pRealized = st.sweptUsdc + paidA + paidB;
            seniorPayout = 0;
            juniorShortfall = 0;
            spreadPayout = pRealized;
        } else {
            pRealized = st.sweptUsdc + paidA + paidB;
            seniorPayout = pRealized < amount ? pRealized : amount;
            juniorShortfall = pRealized < amount ? (amount - pRealized) : 0;
            spreadPayout = pRealized > amount ? (pRealized - amount) : 0;
        }
        st.sweptUsdc = 0;

        // Overdue dispute fee capped by spreadPayout (PRD Section 3.4)
        uint256 overdueFee = 0;
        if (block.timestamp > edge.tMax && spreadPayout > 0) {
            uint256 lateBy = block.timestamp - uint256(edge.tMax);
            uint256 rawOverdue = Math.mulDiv(amount, rAnnual * lateBy, 365 days * 1e18, Math.Rounding.Ceil);
            overdueFee = rawOverdue < spreadPayout ? rawOverdue : spreadPayout;
            spreadPayout -= overdueFee;
        }

        if (!st.earlyFloorRepaid) {
            uint256 adv = st.outstandingAdvance;
            st.outstandingAdvance = 0;
            uint256 toCreditVault = seniorPayout + overdueFee;
            if (toCreditVault > 0) {
                usdc.safeTransfer(address(creditVault), toCreditVault);
            }
            creditVault.recordRepayment(amount, adv, toCreditVault, juniorShortfall, edge.proposer);
        } else if (overdueFee > 0) {
            usdc.safeTransfer(address(creditVault), overdueFee);
            creditVault.creditDonatedSurplus(overdueFee);
        }

        if (spreadPayout > 0) {
            st.spreadPayoutPerShare = (spreadPayout * SHARE_PRECISION) / amount;
            unclaimedSpreadPayouts += spreadPayout;
        }

        registry.markSettled(edgeId);
        emit Settled(edgeId, pRealized, seniorPayout, juniorShortfall, spreadPayout);
    }

    function claimSpread(bytes32 edgeId, uint256 amount) external nonReentrant returns (uint256 usdcOut) {
        if (amount == 0) revert ZeroAmount();
        EdgeVaultState storage st = edgeStates[edgeId];
        if (!st.settled) revert NotSettled();

        st.spreadToken.burn(msg.sender, amount);
        usdcOut = (amount * st.spreadPayoutPerShare) / SHARE_PRECISION;
        if (usdcOut > 0) {
            unclaimedSpreadPayouts -= usdcOut;
            usdc.safeTransfer(msg.sender, usdcOut);
        }

        emit SpreadClaimed(edgeId, msg.sender, amount, usdcOut);
    }

    function _forwardSurplus(uint256 surplus) internal {
        if (surplus > 0) {
            usdc.safeTransfer(address(creditVault), surplus);
            creditVault.creditDonatedSurplus(surplus);
        }
    }
}
