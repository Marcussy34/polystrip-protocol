/**
 * Chain-selected quote / pair fixture for client code.
 *   31337 -> shared-draft/fixtures/fork-quotes.json (Dec 4 ladder at block 98,393,649)
 *   137   -> shared-draft/fixtures/mainnet-quotes.json (Dec 5 / 6 / 7 pair list)
 *            + asks and bids from agent B's packages/shared/src/fixtures/mainnet-quotes.json CLOB snapshot (keyed `legA=>legB`;
 *              the shared-draft placeholder prices are used only for a pair missing from that snapshot)
 *            + questions derived from packages/shared/src/fixtures/mainnet-questions.json
 *   31337 + NEXT_PUBLIC_MARKET_SET=live -> the same mainnet pair list on the live-market local fork, reordered so the
 *            clean Dec 6 pair is first (Dec 6 / Dec 5 / Dec 7), with forkBlock from deployments.live-fork.json
 */
import forkFx from '@shared/fixtures/fork-quotes.json';
import mainnetFx from '@shared/fixtures/mainnet-quotes.json';
import mainnetQuestions from '@polystrip/shared/src/fixtures/mainnet-questions.json';
import mainnetQuotes from '@polystrip/shared/src/fixtures/mainnet-quotes.json';
import deployments from '@deployments';
import { IS_MAINNET } from './chain';
import { IS_LIVE_MARKETS } from './marketSet';

export interface PairFixture {
  id: string;
  label: string;
  tMax: number;
  askYesB: number;
  askNoA: number;
  /** Mainnet only: CLOB top-of-book bids from the snapshot (the Solver prices unwinds from bids). */
  bidYesB?: number;
  bidNoA?: number;
  legA: string;
  legB: string;
  asset: string;
  plain: string;
  warmingAtBoot?: boolean;
}

export interface QuestionFixture {
  questionId: string;
  conditionId: string;
  ancillaryData?: string;
  /** Expected UMA resolution time (unix seconds), mainnet fixtures only. */
  expectedEndUnix?: number;
}

export interface QuoteFixture {
  /** True when prices are a labelled snapshot rather than a live CLOB read. */
  snapshot?: boolean;
  snapshotLabel?: string;
  forkBlock?: number;
  rAnnualBps: number;
  feeBps: number;
  solverFeeBps: number;
  warmupSeconds: number;
  adapter: string;
  pairs: PairFixture[];
  careless: { id: string; label: string; legA: string; legB: string; asset: string; plain: string; quotePairId: string };
  questions: Record<string, QuestionFixture>;
  stress: { pairId: string; prewarmedPairs: number; lender: { collateralUsd: number; leverage: number; liqLtvBps: number }; crashPct: number };
  bondUsd: number;
  capacityUsd: number;
}

function mainnetQuestionMap(): Record<string, QuestionFixture> {
  const out: Record<string, QuestionFixture> = {};
  const seen = new Set<string>();
  for (const m of mainnetQuestions.markets) {
    // `eth-dec7-1500-trap` is the same market as `eth-dec7-1500`; keep one key per conditionId
    // so conditionId -> key lookups stay unambiguous.
    const cid = m.conditionId.toLowerCase();
    if (seen.has(cid)) continue;
    seen.add(cid);
    out[m.id] = { questionId: m.questionId, conditionId: m.conditionId, expectedEndUnix: m.expectedEndUnix };
  }
  return out;
}

function mainnetFixture(): QuoteFixture {
  const book = mainnetQuotes.pairs as Record<string, { askYesB: number; askNoA: number; bidYesB?: number; bidNoA?: number } | undefined>;
  let placeholders = 0;
  const pairs = mainnetFx.pairs.map((p) => {
    const q = book[`${p.legA}=>${p.legB}`];
    if (!q) placeholders += 1;
    return q ? { ...p, askYesB: q.askYesB, askNoA: q.askNoA, bidYesB: q.bidYesB, bidNoA: q.bidNoA } : p;
  });
  const when = mainnetQuotes.capturedAt.slice(0, 16).replace('T', ' ');
  return {
    ...mainnetFx,
    pairs,
    snapshot: true,
    snapshotLabel: `Polymarket CLOB snapshot ${when} UTC, not live${placeholders ? ` (${placeholders} pair(s) on placeholder prices)` : ''}`,
    questions: mainnetQuestionMap(),
  };
}

/** Live-market local fork: mainnet pairs, clean Dec 6 pair first (matches mainnet-questions.json cleanPair). */
function liveForkFixture(): QuoteFixture {
  const m = mainnetFixture();
  const { legA, legB } = mainnetQuestions.cleanPair;
  const isClean = (p: PairFixture) => p.legA === legA && p.legB === legB;
  const pairs = [...m.pairs].sort((a, b) => Number(isClean(b)) - Number(isClean(a)));
  return {
    ...m,
    pairs,
    forkBlock: deployments.forkBlock,
    snapshotLabel: `${m.snapshotLabel} · live markets on local fork @ block ${deployments.forkBlock?.toLocaleString('en-US') ?? '?'}`,
  };
}

export const fx: QuoteFixture = IS_MAINNET ? mainnetFixture() : IS_LIVE_MARKETS ? liveForkFixture() : forkFx;
