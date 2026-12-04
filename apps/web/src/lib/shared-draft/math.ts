/**
 * DRAFT of packages/shared/src/math.ts — written by the frontend owner because the shared
 * module had not landed. Hand over to the agents/shared owner, then repoint the `@shared/*`
 * alias in tsconfig.json + vitest.config.ts to ../../packages/shared/src/*.
 *
 * Units: USDC.e and CTF shares both use 6 decimals. 1 pair = 1 YES(B) + 1 NO(A) = 1_000_000n.
 */

export const ONE = 1_000_000n;
export const BPS = 10_000n;
export const YEAR = 31_536_000n;

export const mulDiv = (a: bigint, b: bigint, d: bigint): bigint => (a * b) / d;
export const mulDivUp = (a: bigint, b: bigint, d: bigint): bigint => (a * b + d - 1n) / d;
export const min = (a: bigint, b: bigint): bigint => (a < b ? a : b);

export interface StripPreview {
  advance: bigint;
  discount: bigint;
  fee: bigint;
}

/**
 * PRD §3.4. `amount` in 6-dp pair units, `tMax`/`now` unix seconds,
 * `rAnnual` and `feeBps` in basis points. Rounds every deduction up (vault-favourable).
 */
export function previewStrip(amount: bigint, tMax: bigint, now: bigint, rAnnual: bigint, feeBps: bigint): StripPreview {
  const dt = tMax > now ? tMax - now : 0n;
  const discount = mulDivUp(amount, rAnnual * dt, BPS * YEAR);
  const fee = mulDivUp(amount, feeBps, BPS);
  const advance = amount > discount + fee ? amount - discount - fee : 0n;
  return { advance, discount, fee };
}

/** Per-pair cost c = ask YES(B) + ask NO(A), 6-dp. */
export const pairCost = (askYesB: bigint, askNoA: bigint): bigint => askYesB + askNoA;
/** Net capital at risk n = c − a. */
export const netCost = (c: bigint, a: bigint): bigint => c - a;
/** c / (c − a) */
export const efficiency = (c: bigint, a: bigint): number => Number(c) / Number(c - a);
/** 1 / (c − a) */
export const payoutMultiple = (c: bigint, a: bigint): number => Number(ONE) / Number(c - a);

/** $X into the best single leg vs $X into pSpread, payout if the spread world resolves (B YES, A NO). */
export function hundredDollarCompare(budget: bigint, askYesB: bigint, askNoA: bigint, advancePerPair: bigint) {
  const c = pairCost(askYesB, askNoA);
  const bestAsk = askYesB < askNoA ? askYesB : askNoA;
  const singleLeg = mulDiv(budget, ONE, bestAsk);
  const spread = mulDiv(budget, ONE, netCost(c, advancePerPair));
  return { singleLeg, spread, bestLeg: askYesB < askNoA ? ('YES(B)' as const) : ('NO(A)' as const) };
}

export type Payouts = readonly [bigint, bigint]; // CTF numerators [YES, NO]

export interface Settlement {
  realized: bigint;
  senior: bigint;
  juniorShortfall: bigint;
  spread: bigint;
}

/** PRD §3.2. Vault is owed `amount` (par). Shortfall is first-loss to Junior; any excess is the trader's spread. */
export function settle(amount: bigint, payoutsA: Payouts, payoutsB: Payouts): Settlement {
  const denA = payoutsA[0] + payoutsA[1];
  const denB = payoutsB[0] + payoutsB[1];
  const realized = mulDiv(amount, payoutsB[0], denB) + mulDiv(amount, payoutsA[1], denA);
  const senior = min(realized, amount);
  return { realized, senior, juniorShortfall: amount - senior, spread: realized - senior };
}

/** Junior absorbs first; Senior only takes loss beyond Junior's assets. */
export function applyLoss(seniorAssets: bigint, juniorAssets: bigint, loss: bigint) {
  const j = min(loss, juniorAssets);
  return { senior: seniorAssets - (loss - j), junior: juniorAssets - j };
}

/** convertToAssets(1e6 shares) style price, 6-dp. */
export const sharePrice = (assets: bigint, shares: bigint): bigint => (shares === 0n ? ONE : mulDiv(assets, ONE, shares));

/** Counterfactual price-based lender (Stress Test A). */
export function lendingModel(collateral: bigint, leverage: bigint, dropBps: bigint, liqLtvBps: bigint) {
  const debt = collateral - collateral / leverage;
  const value = mulDiv(collateral, BPS - dropBps, BPS);
  const ltvBps = value === 0n ? BPS * 100n : mulDiv(debt, BPS, value);
  return { debt, value, ltvBps, liquidated: ltvBps >= liqLtvBps };
}

/** Price drop (bps) at which the lender's LTV reaches the liquidation threshold. */
export const liquidationDropBps = (leverage: bigint, liqLtvBps: bigint): bigint =>
  BPS - mulDiv(BPS - BPS / leverage, BPS, liqLtvBps);

/** Solver early-exit quote: spread marked at (c − 1) per pSpread, less solver fee. */
export function unwindQuote(spreadAmount: bigint, c: bigint, solverFeeBps: bigint): bigint {
  const gross = mulDiv(spreadAmount, c > ONE ? c - ONE : 0n, ONE);
  return gross - mulDivUp(gross, solverFeeBps, BPS);
}
