// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";

interface IUtilizationVault {
    function utilization() external view returns (uint256);
}

/// @title UtilizationFeeHook
/// @notice Uniswap v4 dynamic-fee hook for the standalone `sPolyUSDC / USDC.e` secondary exit pool.
///         Reads `TranchedCreditVault.utilization()` in `beforeSwap` and scales LP swap fees monotonically
///         from 0.05% (500 pips) up to 5.00% (50,000 pips) as the 10-15% idle USDC.e buffer depletes.
///         Uses `LPFeeLibrary.OVERRIDE_FEE_FLAG` so no separate `updateDynamicLPFee` transaction is needed.
contract UtilizationFeeHook is IHooks {
    error OnlyPoolManager();
    error HookNotImplemented();
    error ZeroAddress();

    // Fee tiers in Uniswap v4 hundredths of a bip (pips): 1_000_000 = 100%, 10_000 = 1%, 500 = 0.05%
    uint24 public constant BASE_FEE = 500; // 0.05% when utilization <= 50%
    uint24 public constant KINK_FEE = 10_000; // 1.00% at 85% utilization kink
    uint24 public constant MAX_HOOK_FEE = 50_000; // 5.00% hard cap at 100% utilization

    uint256 public constant RAMP_START_BPS = 5_000; // 50%
    uint256 public constant KINK_UTIL_BPS = 8_500; // 85% (matches vault maxUtilizationBps)
    uint256 public constant MAX_UTIL_BPS = 10_000; // 100%

    IPoolManager public immutable poolManager;
    IUtilizationVault public immutable creditVault;

    constructor(address poolManager_, address creditVault_) {
        if (poolManager_ == address(0) || creditVault_ == address(0)) revert ZeroAddress();
        poolManager = IPoolManager(poolManager_);
        creditVault = IUtilizationVault(creditVault_);
    }

    /// @notice Returns the current dynamic LP fee in pips (500..50_000) as a monotonic function of vault utilization.
    function getDynamicFee() public view returns (uint24) {
        return computeFeeForUtilization(creditVault.utilization());
    }

    /// @notice Pure piecewise-linear kink curve (similar to Aave/Morpho utilization interest curves).
    function computeFeeForUtilization(uint256 utilBps) public pure returns (uint24) {
        if (utilBps <= RAMP_START_BPS) {
            return BASE_FEE;
        }
        if (utilBps <= KINK_UTIL_BPS) {
            uint256 delta = ((utilBps - RAMP_START_BPS) * (KINK_FEE - BASE_FEE)) / (KINK_UTIL_BPS - RAMP_START_BPS);
            return uint24(BASE_FEE + delta);
        }
        if (utilBps >= MAX_UTIL_BPS) {
            return MAX_HOOK_FEE;
        }
        uint256 kinkDelta = ((utilBps - KINK_UTIL_BPS) * (MAX_HOOK_FEE - KINK_FEE)) / (MAX_UTIL_BPS - KINK_UTIL_BPS);
        return uint24(KINK_FEE + kinkDelta);
    }

    /// @notice Overrides the pool's LP fee on every swap using live TranchedCreditVault utilization.
    function beforeSwap(address, PoolKey calldata, SwapParams calldata, bytes calldata)
        external
        view
        override
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        if (msg.sender != address(poolManager)) revert OnlyPoolManager();
        uint24 fee = getDynamicFee();
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, fee | LPFeeLibrary.OVERRIDE_FEE_FLAG);
    }

    function beforeInitialize(address, PoolKey calldata, uint160) external pure override returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterInitialize(address, PoolKey calldata, uint160, int24) external pure override returns (bytes4) {
        revert HookNotImplemented();
    }

    function beforeAddLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        override
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterAddLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure override returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function beforeRemoveLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        override
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterRemoveLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure override returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function afterSwap(address, PoolKey calldata, SwapParams calldata, BalanceDelta, bytes calldata)
        external
        pure
        override
        returns (bytes4, int128)
    {
        revert HookNotImplemented();
    }

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external
        pure
        override
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external
        pure
        override
        returns (bytes4)
    {
        revert HookNotImplemented();
    }
}
