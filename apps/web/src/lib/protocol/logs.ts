import type { Address, Log, PublicClient } from 'viem';

/**
 * Chunked eth_getLogs scanner (IMPLEMENTATION_PLAN Phase 7.4).
 *
 * Polygon RPCs cap the block range of eth_getLogs (often 1k-10k blocks), so reads scan from
 * `fromBlock` (deployBlock on mainnet) to head in windows of `chunk` blocks, retrying with
 * backoff. The window is halved only on range-limit errors (not on timeouts / rate limits) and
 * grows back toward `chunk` after a run of successful requests.
 *
 * With `cache: true` (mainnet) logs older than `head - reorgDepth` are kept in memory and only the
 * new tail is fetched on the next call. With `cache: false` (fork) every call rescans from
 * `fromBlock`, so `evm_revert` resets are reflected exactly as before.
 */
export interface LogScanner {
  scan(): Promise<Log[]>;
}

export interface LogScannerOptions {
  client: PublicClient;
  addresses: Address[];
  fromBlock: bigint;
  chunk: number;
  cache: boolean;
  reorgDepth?: number;
  maxRetries?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Successful requests in a row before the window doubles back toward the configured chunk. */
const GROW_AFTER = 4;

function errorText(e: unknown): string {
  if (!e || typeof e !== 'object') return String(e);
  const x = e as { message?: unknown; shortMessage?: unknown; details?: unknown };
  return [x.message, x.shortMessage, x.details].filter((v) => typeof v === 'string').join(' ');
}

/**
 * True for provider errors that mean "ask for fewer blocks": "block range too large",
 * "query returned more than 10000 results", "Log response size exceeded", "limit exceeded"...
 * Rate limits (429 / "too many requests") and transport errors are retried at the same size.
 */
export function isRangeLimitError(e: unknown): boolean {
  const m = errorText(e).toLowerCase();
  if (/rate.?limit|429|too many requests|requests per second/.test(m)) return false;
  return /range|limit|too many|too large|more than|exceed|10000|10,000|response size/.test(m);
}

export function createLogScanner(o: LogScannerOptions): LogScanner {
  const reorgDepth = BigInt(o.reorgDepth ?? 32);
  const maxRetries = o.maxRetries ?? 4;
  const maxWindow = BigInt(Math.max(1, o.chunk));
  let window = maxWindow;
  let streak = 0; // consecutive successful getLogs calls since the last shrink / grow
  let stable: Log[] = [];
  let stableTo = o.fromBlock - 1n; // last block whose logs are in `stable`
  let inflight: Promise<Log[]> | null = null;

  async function fetchRange(from: bigint, to: bigint): Promise<Log[]> {
    const out: Log[] = [];
    let start = from;
    let attempt = 0;
    while (start <= to) {
      const end = start + window - 1n > to ? to : start + window - 1n;
      try {
        out.push(...(await o.client.getLogs({ address: o.addresses, fromBlock: start, toBlock: end })));
        start = end + 1n;
        attempt = 0;
        if (window < maxWindow && ++streak >= GROW_AFTER) {
          window = window * 2n > maxWindow ? maxWindow : window * 2n;
          streak = 0;
        }
      } catch (e) {
        attempt += 1;
        streak = 0;
        if (attempt > maxRetries) throw e;
        // Range-limit errors: halve the window. Anything else (timeouts, 429s): same window.
        // Either way retry the same start after a backoff.
        if (window > 1n && isRangeLimitError(e)) window /= 2n;
        await sleep(250 * 2 ** (attempt - 1));
      }
    }
    return out;
  }

  async function run(): Promise<Log[]> {
    const head = await o.client.getBlockNumber();
    if (!o.cache) return head < o.fromBlock ? [] : fetchRange(o.fromBlock, head);
    const safeTo = head > reorgDepth ? head - reorgDepth : 0n;
    if (safeTo > stableTo) {
      stable = stable.concat(await fetchRange(stableTo + 1n, safeTo));
      stableTo = safeTo;
    }
    const tail = head > stableTo ? await fetchRange(stableTo + 1n, head) : [];
    return stable.concat(tail);
  }

  return {
    scan() {
      // Concurrent readers (agents feed, audit, resolution) share one scan.
      inflight ??= run().finally(() => {
        inflight = null;
      });
      return inflight;
    },
  };
}
