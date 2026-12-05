import { describe, expect, it } from 'vitest';
import { defaultMinOut, solverFairPayout } from './solverQuote';

describe('solverFairPayout', () => {
  it('matches spread * (bidYesB + bidNoA - 1) - taker fees - $0.02', () => {
    // 2 pairs, bids 0.535 + 0.893 = 1.428 -> gross edge 0.856; fees 2*0.01*(0.535*0.465 + 0.893*0.107) = 0.0068866
    const fair = solverFairPayout(2_000_000n, 535_000n, 893_000n);
    expect(fair).toBe(856_000n - 6_887n - 20_000n);
    expect(defaultMinOut(fair)).toBe(fair - (fair * 300n) / 10_000n);
  });

  it('is 0 when bids sum below par (nothing to pay) or amount is 0', () => {
    expect(solverFairPayout(2_000_000n, 400_000n, 500_000n)).toBe(0n);
    expect(solverFairPayout(0n, 535_000n, 893_000n)).toBe(0n);
  });
});
