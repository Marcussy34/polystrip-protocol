// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {HookMiner} from "v4-periphery/test/shared/HookMiner.sol";
import {TranchedCreditVault} from "../../src/TranchedCreditVault.sol";
import {UtilizationFeeHook} from "../../src/hooks/UtilizationFeeHook.sol";

/// @title UtilizationFeeHookForkTest
/// @notice HOOK-1: Verifies UtilizationFeeHook on Polygon Mainnet's real Uniswap v4 PoolManager (0x6736...)
///         at pinned block 98,393,649: monotonic dynamic fee scaling + live sPolyUSDC -> USDC.e secondary exit swaps.
contract UtilizationFeeHookForkTest is Test {
    uint256 internal constant FORK_BLOCK = 98_393_649;

    address internal constant USDC_E = 0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174;
    address internal constant POOL_MANAGER = 0x67366782805870060151383F4BbFF9daB53e5cD6;

    TranchedCreditVault internal creditVault;
    UtilizationFeeHook internal hook;
    PoolModifyLiquidityTest internal modifyLiquidityRouter;
    PoolSwapTest internal swapRouter;
    PoolKey internal poolKey;
    bool internal sPolyIsToken0;

    address internal lp = makeAddr("polystrip-v4-lp");
    address internal saver = makeAddr("polystrip-v4-saver");

    function setUp() public {
        string memory rpc = vm.envOr("POLYGON_ARCHIVE_RPC", string("https://polygon.drpc.org"));
        vm.createSelectFork(rpc, FORK_BLOCK);

        // Deploy TranchedCreditVault where this test contract acts as polyStripVault to control utilization cleanly
        creditVault = new TranchedCreditVault(USDC_E, 10_000e6, 1_000, 9_500);
        creditVault.setPolyStripVault(address(this));

        // Mine BEFORE_SWAP_FLAG CREATE2 salt and deploy UtilizationFeeHook
        uint160 flags = uint160(Hooks.BEFORE_SWAP_FLAG);
        bytes memory constructorArgs = abi.encode(POOL_MANAGER, address(creditVault));
        (address hookAddr, bytes32 salt) =
            HookMiner.find(address(this), flags, type(UtilizationFeeHook).creationCode, constructorArgs);
        hook = new UtilizationFeeHook{salt: salt}(POOL_MANAGER, address(creditVault));
        assertEq(address(hook), hookAddr);

        // Deploy v4 test routers pointing to Polygon's live PoolManager
        modifyLiquidityRouter = new PoolModifyLiquidityTest(IPoolManager(POOL_MANAGER));
        swapRouter = new PoolSwapTest(IPoolManager(POOL_MANAGER));

        // Seed Senior ($850) + Junior ($150) = $1,000 TVL
        address sPoly = address(creditVault.sPolyUSDC());
        address jPoly = address(creditVault.jPolyUSDC());
        deal(USDC_E, lp, 2_000e6);
        vm.startPrank(lp);
        IERC20(USDC_E).approve(sPoly, type(uint256).max);
        IERC20(USDC_E).approve(jPoly, type(uint256).max);
        creditVault.sPolyUSDC().deposit(850e6, lp);
        creditVault.jPolyUSDC().deposit(150e6, lp);
        vm.stopPrank();

        // Sort currencies and compute exact 1:1 par sqrtPriceX96 accounting for 12-dec sPolyUSDC vs 6-dec USDC.e
        // 1 sPolyUSDC (1e12 raw) == 1 USDC.e (1e6 raw)
        uint160 sqrtPriceX96;
        if (sPoly < USDC_E) {
            sPolyIsToken0 = true;
            poolKey = PoolKey({
                currency0: Currency.wrap(sPoly),
                currency1: Currency.wrap(USDC_E),
                fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
                tickSpacing: 60,
                hooks: IHooks(address(hook))
            });
            // price = token1 / token0 = 1e6 / 1e12 = 1e-6 -> sqrt(price) = 1e-3 -> 2^96 / 1000
            sqrtPriceX96 = uint160((uint256(1) << 96) / 1000);
        } else {
            sPolyIsToken0 = false;
            poolKey = PoolKey({
                currency0: Currency.wrap(USDC_E),
                currency1: Currency.wrap(sPoly),
                fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
                tickSpacing: 60,
                hooks: IHooks(address(hook))
            });
            // price = token1 / token0 = 1e12 / 1e6 = 1e6 -> sqrt(price) = 1e3 -> 2^96 * 1000
            sqrtPriceX96 = uint160((uint256(1) << 96) * 1000);
        }

        // Initialize pool on Polygon's live Uniswap v4 PoolManager
        int24 initTick = IPoolManager(POOL_MANAGER).initialize(poolKey, sqrtPriceX96);
        int24 centerTick = (initTick / 60) * 60;

        // Provide wide liquidity around 1:1 par
        vm.startPrank(lp);
        IERC20(USDC_E).approve(address(modifyLiquidityRouter), type(uint256).max);
        IERC20(sPoly).approve(address(modifyLiquidityRouter), type(uint256).max);
        modifyLiquidityRouter.modifyLiquidity(
            poolKey,
            ModifyLiquidityParams({
                tickLower: centerTick - 600,
                tickUpper: centerTick + 600,
                liquidityDelta: 5e12,
                salt: bytes32(0)
            }),
            ""
        );
        vm.stopPrank();
    }

    /// @notice HOOK-1: Verifies fee rises monotonically with utilization() and real swaps succeed on Polygon PoolManager.
    function test_HookFeeTracksUtilization() public {
        // 1. Pure monotonic curve check (0% -> 50% -> 67.5% -> 85% -> 92.5% -> 100%)
        uint24 f0 = hook.computeFeeForUtilization(0);
        uint24 f50 = hook.computeFeeForUtilization(5_000);
        uint24 f67 = hook.computeFeeForUtilization(6_750);
        uint24 f85 = hook.computeFeeForUtilization(8_500);
        uint24 f92 = hook.computeFeeForUtilization(9_250);
        uint24 f100 = hook.computeFeeForUtilization(10_000);

        assertEq(f0, 500); // 0.05%
        assertEq(f50, 500);
        assertGt(f67, f50);
        assertEq(f85, 10_000); // 1.00%
        assertGt(f92, f85);
        assertEq(f100, 50_000); // 5.00% cap

        // 2. Live swap at 0% utilization (fee = 0.05%)
        address sPoly = address(creditVault.sPolyUSDC());
        deal(USDC_E, saver, 20e6);
        vm.startPrank(saver);
        IERC20(USDC_E).approve(sPoly, type(uint256).max);
        uint256 shares = creditVault.sPolyUSDC().deposit(20e6, saver);
        IERC20(sPoly).approve(address(swapRouter), type(uint256).max);

        uint256 halfShares = shares / 2;
        uint256 usdcBeforeLow = IERC20(USDC_E).balanceOf(saver);
        swapRouter.swap(
            poolKey,
            SwapParams({
                zeroForOne: sPolyIsToken0,
                amountSpecified: -int256(halfShares), // exact input of 10 sPolyUSDC
                sqrtPriceLimitX96: sPolyIsToken0 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
        uint256 outLowUtil = IERC20(USDC_E).balanceOf(saver) - usdcBeforeLow;
        vm.stopPrank();
        assertGt(outLowUtil, 9_500_000); // ~$9.99 out at 0.05% fee

        // 3. Push vault utilization to ~88% via fundAdvance -> hook fee jumps above 1%
        creditVault.fundAdvance(900e6, 895e6, makeAddr("trader-util"));
        uint256 utilHigh = creditVault.utilization();
        assertGt(utilHigh, 8_500);
        uint24 liveFeeHigh = hook.getDynamicFee();
        assertGt(liveFeeHigh, 10_000);
        assertLe(liveFeeHigh, 50_000);

        // 4. Live swap at high utilization still exits cleanly, paying strictly higher dynamic fee (less USDC.e out)
        vm.startPrank(saver);
        uint256 usdcBeforeHigh = IERC20(USDC_E).balanceOf(saver);
        swapRouter.swap(
            poolKey,
            SwapParams({
                zeroForOne: sPolyIsToken0,
                amountSpecified: -int256(halfShares),
                sqrtPriceLimitX96: sPolyIsToken0 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
        uint256 outHighUtil = IERC20(USDC_E).balanceOf(saver) - usdcBeforeHigh;
        vm.stopPrank();

        assertGt(outHighUtil, 9_000_000);
        assertLt(outHighUtil, outLowUtil); // Higher dynamic fee charged at high utilization
    }
}
