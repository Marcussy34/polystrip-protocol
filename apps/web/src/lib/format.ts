import { ONE } from '@shared/math';

/**
 * Display rules (one place):
 *   dollars → 2 dp · per-share prices → 4 dp · efficiency / multiples → 1 dp with "×"
 *   nothing on screen shows more than 4 dp.
 */

/** 6-dp bigint → number (display only, never fed back into math). */
export const toNum = (v: bigint, decimals = 6) => Number(v) / 10 ** decimals;

export const usd = (v: bigint) => {
  const n = toNum(v);
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? '−' : ''}$${s}`;
};
export const usdN = (n: number) => usd(BigInt(Math.round(n * 1e6)));
export const signedUsd = (v: bigint) => `${v >= 0n ? '+' : ''}${usd(v)}`;
export const ratio = (n: number) => `${n.toFixed(1)}×`;
export const pct = (bps: bigint) => `${(Number(bps) / 100).toFixed(1)}%`;
/** Per-share price, 4 dp, with $ sign. */
export const price = (v: bigint) => `$${toNum(v).toFixed(4)}`;
export const shares = (v: bigint) => toNum(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
export const pairs = (v: bigint) => `${shares(v)} ${v === ONE ? 'pair' : 'pairs'}`;
export const native = (wei: bigint) => `${(Number(wei) / 1e18).toFixed(4)} POL`;
export const short = (h: string, head = 6, tail = 4) => {
  const mock = h.startsWith('mock:');
  const raw = mock ? h.slice(5) : h;
  return `${mock ? 'mock:' : ''}${raw.slice(0, head)}…${raw.slice(-tail)}`;
};
export const clock = (secs: number) => {
  const s = Math.max(0, Math.floor(secs));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
export const hhmmss = (ts: number) => new Date(ts * 1000).toISOString().slice(11, 19);
export const parseShares = (s: string): bigint => {
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? BigInt(Math.round(n * 1e6)) : 0n;
};
export { ONE };
