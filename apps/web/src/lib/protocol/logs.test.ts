import { describe, expect, it } from 'vitest';
import type { Log, PublicClient } from 'viem';
import { createLogScanner, isRangeLimitError } from './logs';

/** Fake client: one log per block in [from, to]; rejects ranges wider than `limit`. */
function fakeClient(opts: { head: bigint; limit: bigint; failFirst?: number; failMessage?: string }) {
  let failsLeft = opts.failFirst ?? 0;
  const calls: [bigint, bigint][] = [];
  const client = {
    head: opts.head,
    async getBlockNumber() {
      return client.head;
    },
    async getLogs({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) {
      calls.push([fromBlock, toBlock]);
      if (failsLeft > 0) {
        failsLeft -= 1;
        throw new Error(opts.failMessage ?? 'request timed out');
      }
      if (toBlock - fromBlock + 1n > opts.limit) throw new Error('block range too large');
      const out: Log[] = [];
      for (let b = fromBlock; b <= toBlock; b++) out.push({ blockNumber: b } as Log);
      return out;
    },
  };
  return { client, calls };
}

describe('createLogScanner', () => {
  it('scans fromBlock..head in chunks without gaps or overlap', async () => {
    const { client, calls } = fakeClient({ head: 1_049n, limit: 10_000n });
    const s = createLogScanner({ client: client as unknown as PublicClient, addresses: [], fromBlock: 1_000n, chunk: 20, cache: false });
    const logs = await s.scan();
    expect(logs.map((l) => l.blockNumber)).toEqual(Array.from({ length: 50 }, (_, i) => 1_000n + BigInt(i)));
    expect(calls).toEqual([[1_000n, 1_019n], [1_020n, 1_039n], [1_040n, 1_049n]]);
  });

  it('halves the window when the RPC rejects the range', async () => {
    const { client } = fakeClient({ head: 1_099n, limit: 25n });
    const s = createLogScanner({ client: client as unknown as PublicClient, addresses: [], fromBlock: 1_000n, chunk: 100, cache: false, maxRetries: 5 });
    const logs = await s.scan();
    expect(logs).toHaveLength(100);
  });

  it('caches stable blocks and only refetches the reorg tail + new blocks', async () => {
    const { client, calls } = fakeClient({ head: 1_100n, limit: 10_000n });
    const s = createLogScanner({ client: client as unknown as PublicClient, addresses: [], fromBlock: 1_000n, chunk: 2_000, cache: true, reorgDepth: 10 });
    expect(await s.scan()).toHaveLength(101);
    calls.length = 0;
    client.head = 1_105n;
    const logs = await s.scan();
    expect(logs).toHaveLength(106);
    // stable 1,091..1,095 then tail 1,096..1,105
    expect(calls).toEqual([[1_091n, 1_095n], [1_096n, 1_105n]]);
  });

  it('does not shrink the window on non-range errors (timeouts, rate limits)', async () => {
    const { client, calls } = fakeClient({ head: 1_039n, limit: 10_000n, failFirst: 2, failMessage: 'HTTP 429 Too Many Requests' });
    const s = createLogScanner({ client: client as unknown as PublicClient, addresses: [], fromBlock: 1_000n, chunk: 20, cache: false });
    expect(await s.scan()).toHaveLength(40);
    expect(calls).toEqual([[1_000n, 1_019n], [1_000n, 1_019n], [1_000n, 1_019n], [1_020n, 1_039n]]);
  });

  it('grows the window back toward the configured chunk after successes', async () => {
    // One range error up front, then the provider accepts anything.
    const { client, calls } = fakeClient({ head: 1_199n, limit: 10_000n, failFirst: 1, failMessage: 'block range too large' });
    const s = createLogScanner({ client: client as unknown as PublicClient, addresses: [], fromBlock: 1_000n, chunk: 20, cache: false });
    expect(await s.scan()).toHaveLength(200);
    const widths = calls.slice(1).map(([a, b]) => Number(b - a + 1n));
    expect(widths.slice(0, 4)).toEqual([10, 10, 10, 10]);
    expect(widths[4]).toBe(20);
    expect(widths.at(-1)).toBe(20);
  });

  it('classifies range-limit errors', () => {
    expect(isRangeLimitError(new Error('block range too large'))).toBe(true);
    expect(isRangeLimitError(new Error('query returned more than 10000 results'))).toBe(true);
    expect(isRangeLimitError(new Error('Log response size exceeded'))).toBe(true);
    expect(isRangeLimitError(new Error('request timed out'))).toBe(false);
    expect(isRangeLimitError(new Error('HTTP 429 Too Many Requests'))).toBe(false);
  });
});
