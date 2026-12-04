/**
 * Exact Polymarket taker fee formula (Nov 20, 2026 schedule, PRD Appendix C3):
 *   fee = shares * rate * p * (1 - p)
 * Makers pay 0. CTF redemption at expiry pays 0.
 */
export function computePolymarketTakerFeeUsd(
  shares: number,
  fillPrice: number,
  feeRate = 0.01
): number {
  if (fillPrice <= 0 || fillPrice >= 1 || shares <= 0 || feeRate <= 0) return 0;
  return shares * feeRate * fillPrice * (1 - fillPrice);
}

/**
 * Evaluates whether filling a trader's UnwindIntent is profitable for an Exit Solver Agent.
 * All USDC amounts in 6-decimal integer units (1e6 = $1.00).
 */
export function evaluateUnwindProfitability(params: {
  spreadAmount: bigint; // 6-dec shares
  bidYesB: bigint; // 6-dec price (e.g. 190_000 = $0.19)
  bidNoA: bigint; // 6-dec price (e.g. 946_000 = $0.946)
  minUsdcOut: bigint; // 6-dec minimum trader payout
  feeRate?: number;
  minSolverMarginUsdc?: bigint; // 6-dec
}): {
  profitable: boolean;
  grossProceedsUsdc: bigint;
  takerFeesUsdc: bigint;
  maxUsdcToTrader: bigint;
  recommendedUsdcToTrader: bigint;
  expectedSolverProfitUsdc: bigint;
} {
  const shares = Number(params.spreadAmount) / 1e6;
  const pYesB = Number(params.bidYesB) / 1e6;
  const pNoA = Number(params.bidNoA) / 1e6;
  const rate = params.feeRate ?? 0.01;

  const grossUsd = shares * (pYesB + pNoA);
  const feeUsd =
    computePolymarketTakerFeeUsd(shares, pYesB, rate) +
    computePolymarketTakerFeeUsd(shares, pNoA, rate);

  const grossProceedsUsdc = BigInt(Math.floor(grossUsd * 1e6));
  const takerFeesUsdc = BigInt(Math.ceil(feeUsd * 1e6));
  const parCost = params.spreadAmount;
  const netAfterPar = grossProceedsUsdc - takerFeesUsdc - parCost;
  const margin = params.minSolverMarginUsdc ?? 20_000n; // $0.02 default min margin

  const maxUsdcToTrader = netAfterPar > 0n ? netAfterPar : 0n;
  const expectedSolverProfitUsdc = netAfterPar - params.minUsdcOut;
  const profitable = expectedSolverProfitUsdc >= margin;

  return {
    profitable,
    grossProceedsUsdc,
    takerFeesUsdc,
    maxUsdcToTrader,
    recommendedUsdcToTrader: params.minUsdcOut,
    expectedSolverProfitUsdc,
  };
}
