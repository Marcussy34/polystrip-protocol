import { parseAbi, type Address } from 'viem';

/**
 * Uniswap v4 sPolyUSDC -> USDC.e exit swap through UtilizationFeeHook, via the PoolSwapTest-style
 * router recorded as `v4SwapRouter` in deployments. Shared by the browser (mainnet: trader wallet
 * signs) and the fork-only server route (Anvil deployer signs).
 */
export const V4_SWAP_ROUTER_ABI = parseAbi([
  'struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }',
  'struct SwapParams { bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; }',
  'struct TestSettings { bool takeClaims; bool settleUsingBurn; }',
  'function swap(PoolKey key, SwapParams params, TestSettings testSettings, bytes hookData) payable returns (int256)',
]);

const MIN_SQRT_PRICE_PLUS_1 = 4295128740n;
const MAX_SQRT_PRICE_MINUS_1 = 1461446703485210103287273052203988822378723970341n;
const DYNAMIC_FEE_FLAG = 0x800000;

/** Mainnet guardrails for the browser-signed v4 exit: fill at most 1% from par, at most 1 sPolyUSDC-equivalent. */
export const MAINNET_V4_PRICE_LIMIT_BPS = 100;
export const MAINNET_V4_MAX_USDC = 1_000_000n;
const Q96 = 2n ** 96n;

function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

/**
 * sqrtPriceLimitX96 `limitBps` (price terms) worse than par for selling sPolyUSDC.
 * Par: 1 sPolyUSDC (12-dec) = 1 USDC.e (6-dec), so the raw price token1/token0 is 1e-6 when sPolyUSDC
 * is currency0 (sqrt = 2^96 / 1000) and 1e6 when it is currency1 (sqrt = 2^96 * 1000).
 *   zeroForOne (sPoly = currency0): price falls  -> limit = par * sqrt(1 - bps)
 *   oneForZero (sPoly = currency1): price rises  -> limit = par * sqrt(1 + bps)
 */
export function parSqrtPriceLimitX96(sPolyIsToken0: boolean, limitBps: number): bigint {
  const bps = BigInt(limitBps);
  const par = sPolyIsToken0 ? Q96 / 1000n : Q96 * 1000n;
  const factor = sPolyIsToken0 ? 10_000n - bps : 10_000n + bps;
  return isqrt((par * par * factor) / 10_000n);
}

/**
 * Exact-input swap of `amountUsdc` (6-dec) worth of sPolyUSDC (12-dec shares) for USDC.e.
 * `priceLimitBps` (mainnet) bounds the fill to that far from par instead of the full tick range;
 * omitted (fork) it uses MIN/MAX sqrt price as before.
 */
export function v4ExitSwapArgs(sPoly: Address, usdc: Address, hook: Address, amountUsdc: bigint, priceLimitBps?: number) {
  const sPolyIsToken0 = sPoly.toLowerCase() < usdc.toLowerCase();
  const shares = amountUsdc * 1_000_000n; // 6-dec USDC -> 12-dec sPolyUSDC
  const poolKey = sPolyIsToken0
    ? { currency0: sPoly, currency1: usdc, fee: DYNAMIC_FEE_FLAG, tickSpacing: 60, hooks: hook }
    : { currency0: usdc, currency1: sPoly, fee: DYNAMIC_FEE_FLAG, tickSpacing: 60, hooks: hook };
  return {
    shares,
    args: [
      poolKey,
      {
        zeroForOne: sPolyIsToken0,
        amountSpecified: -shares,
        sqrtPriceLimitX96:
          priceLimitBps !== undefined ? parSqrtPriceLimitX96(sPolyIsToken0, priceLimitBps) : sPolyIsToken0 ? MIN_SQRT_PRICE_PLUS_1 : MAX_SQRT_PRICE_MINUS_1,
      },
      { takeClaims: false, settleUsingBurn: false },
      '0x',
    ] as const,
  };
}
