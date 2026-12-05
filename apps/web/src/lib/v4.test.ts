import { describe, expect, it } from 'vitest';
import { parSqrtPriceLimitX96 } from './v4';

const Q96 = 2n ** 96n;
const priceOf = (sqrtX96: bigint) => (Number(sqrtX96) / Number(Q96)) ** 2;

describe('parSqrtPriceLimitX96', () => {
  it('sPolyUSDC = currency0 (zeroForOne): limit 1% below par price 1e-6', () => {
    const p = priceOf(parSqrtPriceLimitX96(true, 100));
    expect(p / 1e-6).toBeCloseTo(0.99, 6);
  });
  it('sPolyUSDC = currency1 (oneForZero): limit 1% above par price 1e6', () => {
    const p = priceOf(parSqrtPriceLimitX96(false, 100));
    expect(p / 1e6).toBeCloseTo(1.01, 6);
  });
});
