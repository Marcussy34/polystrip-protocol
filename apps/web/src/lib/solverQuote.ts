import { evaluateUnwindProfitability } from '@polystrip/shared/src/fees';

/**
 * Mirror of the mainnet Solver's pricing (agents/polystrip-agents/src/solver.ts `fairPayout`):
 *   fair = spread * (bidYesB + bidNoA - 1) - Polymarket taker fees - solver margin
 * The Solver declines any intent whose minUsdcOut exceeds `fair` at fill time, so the web default
 * sits a tolerance below fair to survive small bid moves between signing and filling.
 * All amounts 6-dec. Bids come from the CLOB snapshot fixture; the Solver re-reads live bids.
 */
export const SOLVER_MARGIN_USDC = 20_000n; // $0.02, solver.ts SOLVER_MARGIN_USDC default
export const MIN_OUT_TOLERANCE_BPS = 300n; // 3% below fair

export function solverFairPayout(spreadAmount: bigint, bidYesB: bigint, bidNoA: bigint): bigint {
  if (spreadAmount <= 0n) return 0n;
  const ev = evaluateUnwindProfitability({ spreadAmount, bidYesB, bidNoA, minUsdcOut: 0n, minSolverMarginUsdc: SOLVER_MARGIN_USDC });
  const fair = ev.maxUsdcToTrader - SOLVER_MARGIN_USDC;
  return fair > 0n ? fair : 0n;
}

export function defaultMinOut(fair: bigint): bigint {
  return fair - (fair * MIN_OUT_TOLERANCE_BPS) / 10_000n;
}
