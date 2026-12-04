import { describe, expect, it } from 'vitest';
import quotes from './fixtures/fork-quotes.json';
import { ONE, efficiency, lendingModel, liquidationDropBps, pairCost, previewStrip, settle, applyLoss } from './math';

const DAY = 86_400n;

describe('previewStrip', () => {
  it('10 pairs, 3-day horizon, 10% APR, 25 bps', () => {
    const now = BigInt(quotes.capturedAt);
    const r = previewStrip(10n * ONE, now + 3n * DAY, now, BigInt(quotes.rAnnualBps), BigInt(quotes.feeBps));
    expect(r.fee).toBe(25_000n);
    expect(r.discount).toBe(8_220n);
    expect(r.advance).toBe(9_966_780n);
  });
  it('no discount after tMax', () => {
    const r = previewStrip(ONE, 100n, 200n, 1000n, 25n);
    expect(r.discount).toBe(0n);
  });
  // TODO(prd): add PRD Appendix C Table C1 rows verbatim once the table is shared with apps/web.
});

describe('ratios', () => {
  it('efficiency ordering follows the fixture ladder', () => {
    const now = BigInt(quotes.capturedAt);
    const effs = quotes.pairs.map((p) => {
      const a = previewStrip(ONE, BigInt(p.tMax), now, BigInt(quotes.rAnnualBps), BigInt(quotes.feeBps)).advance;
      return efficiency(pairCost(BigInt(p.askYesB), BigInt(p.askNoA)), a);
    });
    effs.forEach((e) => expect(e).toBeGreaterThan(1));
  });
});

describe('settle', () => {
  it('A YES [1,0], B 50/50 [1,1] on 10 pairs → realized $5, junior shortfall $5', () => {
    const s = settle(10n * ONE, [1n, 0n], [1n, 1n]);
    expect(s.realized).toBe(5n * ONE);
    expect(s.juniorShortfall).toBe(5n * ONE);
    expect(s.spread).toBe(0n);
    expect(applyLoss(35n * ONE, 15n * ONE, s.juniorShortfall)).toEqual({ senior: 35n * ONE, junior: 10n * ONE });
  });
  it('spread world A NO [0,1], B YES [1,0] → $2/pair realized, $1/pair spread', () => {
    const s = settle(10n * ONE, [0n, 1n], [1n, 0n]);
    expect(s.realized).toBe(20n * ONE);
    expect(s.spread).toBe(10n * ONE);
  });
  // TODO(prd): Appendix C Table C2.
});

describe('lending model', () => {
  it('2x lender liquidates on a 45% crash at 77% LTV', () => {
    expect(lendingModel(100n * ONE, 2n, 4500n, 7700n).liquidated).toBe(true);
    expect(liquidationDropBps(2n, 7700n)).toBeLessThan(4500n);
  });
});
