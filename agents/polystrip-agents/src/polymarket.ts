import type { Hex } from "viem";
import type { ChainFixtures, PairQuote } from "@polystrip/shared";

/**
 * Read-only Polymarket public API helpers (no auth, no identifying headers).
 *   Gamma: conditionId -> clobTokenIds (YES, NO)
 *   CLOB:  tokenId -> order book (best bid / best ask)
 * All prices returned as 6-dec integers (1_000_000 = $1.00).
 */
const GAMMA = process.env.POLYMARKET_GAMMA_URL ?? "https://gamma-api.polymarket.com";
const CLOB = process.env.POLYMARKET_CLOB_URL ?? "https://clob.polymarket.com";
const TIMEOUT_MS = 8_000;

async function getJson(url: string): Promise<any> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

function to6(p: string | number): number {
  return Math.round(Number(p) * 1e6);
}

export interface GammaMarket {
  conditionId: Hex;
  question: string;
  yesToken: string;
  noToken: string;
  bestBidYes?: number;
  bestAskYes?: number;
  closed: boolean;
  acceptingOrders: boolean;
}

export async function fetchGammaMarket(conditionId: Hex): Promise<GammaMarket> {
  const data = await getJson(`${GAMMA}/markets?condition_ids=${conditionId}`);
  const m = (Array.isArray(data) ? data : []).find(
    (x: any) => String(x.conditionId).toLowerCase() === conditionId.toLowerCase()
  );
  if (!m) throw new Error(`Gamma: no market for conditionId ${conditionId}`);
  const outcomes: string[] = JSON.parse(m.outcomes);
  const tokens: string[] = JSON.parse(m.clobTokenIds);
  const yesIdx = outcomes.findIndex((o) => o.toLowerCase() === "yes");
  const noIdx = outcomes.findIndex((o) => o.toLowerCase() === "no");
  if (yesIdx < 0 || noIdx < 0 || tokens.length !== 2) throw new Error(`Gamma: unexpected outcomes for ${conditionId}`);
  return {
    conditionId,
    question: m.question,
    yesToken: tokens[yesIdx],
    noToken: tokens[noIdx],
    bestBidYes: m.bestBid !== undefined ? to6(m.bestBid) : undefined,
    bestAskYes: m.bestAsk !== undefined ? to6(m.bestAsk) : undefined,
    closed: Boolean(m.closed),
    acceptingOrders: Boolean(m.acceptingOrders),
  };
}

export async function fetchBestBidAsk(tokenId: string): Promise<{ bid: number; ask: number }> {
  const book = await getJson(`${CLOB}/book?token_id=${tokenId}`);
  const bids: number[] = (book.bids ?? []).map((l: any) => Number(l.price));
  const asks: number[] = (book.asks ?? []).map((l: any) => Number(l.price));
  if (bids.length === 0 || asks.length === 0) throw new Error(`CLOB: empty book side for token ${tokenId}`);
  return { bid: to6(Math.max(...bids)), ask: to6(Math.min(...asks)) };
}

/** Live quote for edge A => B: YES(B) and NO(A) top of book. */
export async function fetchLivePairQuote(conditionIdA: Hex, conditionIdB: Hex): Promise<PairQuote> {
  const [mA, mB] = await Promise.all([fetchGammaMarket(conditionIdA), fetchGammaMarket(conditionIdB)]);
  if (mA.closed || mB.closed) throw new Error("Gamma reports a leg as closed");
  const [yesB, noA] = await Promise.all([fetchBestBidAsk(mB.yesToken), fetchBestBidAsk(mA.noToken)]);
  return {
    conditionIdA,
    conditionIdB,
    askYesB: yesB.ask,
    askNoA: noA.ask,
    bidYesB: yesB.bid,
    bidNoA: noA.bid,
  };
}

export interface ResolvedQuote extends PairQuote {
  origin: "live" | "snapshot";
  note?: string;
}

/**
 * Live Polymarket quote first (when `tryLive`), then the chain's snapshot fixture.
 *
 * `allowSnapshot` gates the fallback. On Polygon Mainnet callers pass `false` unless the operator
 * passed `--allow-snapshot`: the snapshot (packages/shared/src/fixtures/mainnet-quotes.json) is a
 * build-time capture, so silently using it would pay a solver fair value from stale bids, or have the
 * quote signer attest hours-old asks as fresh. Fork callers keep the default (`true`).
 *
 * Throws if neither is available, or if only the snapshot is available and `allowSnapshot` is false.
 */
export async function resolvePairQuote(
  fixtures: ChainFixtures,
  conditionIdA: Hex,
  conditionIdB: Hex,
  tryLive: boolean,
  allowSnapshot = true
): Promise<ResolvedQuote> {
  let liveErr: string | undefined;
  if (tryLive) {
    try {
      return { ...(await fetchLivePairQuote(conditionIdA, conditionIdB)), origin: "live" };
    } catch (err: any) {
      liveErr = String(err?.message ?? err).slice(0, 160);
    }
  }
  if (!allowSnapshot) {
    throw new Error(
      `Live Polymarket quote unavailable for pair ${conditionIdA} => ${conditionIdB}` +
        (liveErr ? ` (${liveErr})` : "") +
        `. Refusing to fall back to the build-time snapshot (mainnet-quotes.json) on Polygon Mainnet: ` +
        `its prices may be hours old. Retry when Gamma/CLOB is reachable, or pass --allow-snapshot to ` +
        `accept the stale snapshot explicitly.`
    );
  }
  const snap = fixtures.quoteFor(conditionIdA, conditionIdB);
  if (!snap) {
    throw new Error(
      `No quote for pair ${conditionIdA} => ${conditionIdB}` + (liveErr ? ` (live fetch failed: ${liveErr})` : "")
    );
  }
  return { ...snap, origin: "snapshot", ...(liveErr ? { note: `live fetch failed: ${liveErr}` } : {}) };
}
