import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Address, Hex } from "viem";

export interface PolyStripDeployments {
  chainId: number;
  /** Pinned fork block (fork deployments). Mainnet deployments use deployBlock instead. */
  forkBlock?: number;
  /** First block of the live deployment (Polygon Mainnet). Start chunked eth_getLogs scans here. */
  deployBlock?: number;
  usdcE: Address;
  ctf: Address;
  umaCtfAdapter: Address;
  oov3: Address;
  uniswapV4PoolManager: Address;
  legacyCtfAdapter: Address;
  fastChallengeArbitrator: Address;
  umaOov3Arbitrator: Address;
  tranchedCreditVault: Address;
  sPolyUSDC: Address;
  jPolyUSDC: Address;
  implicationRegistry: Address;
  polyStripVault: Address;
  intentUnwindRouter: Address;
  /** Fork-only Beat 3 benchmark. Omitted on Polygon Mainnet. */
  mockLendingVault?: Address;
  deployer: Address;
  quoteSigner: Address;
  rulingSigner: Address;
  discoveryAgent: Address;
  hunterAgent: Address;
  solverAgent: Address;
  trader: Address;
  utilizationFeeHook?: Address;
  v4LiquidityRouter?: Address;
  v4SwapRouter?: Address;
  /** Mainnet: official Uniswap v4 PositionManager that holds the deployer-owned LP NFT. */
  v4PositionManager?: Address;
  v4LpTokenId?: number;
}

export const POLYGON_MAINNET_CHAIN_ID = 137;

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/** Chain id selected via the CHAIN_ID env var (default: local fork). */
export function activeChainId(): number {
  const raw = typeof process !== "undefined" ? process.env.CHAIN_ID : undefined;
  return raw ? Number(raw) : 31337;
}

export function isMainnetChain(chainId: number = activeChainId()): boolean {
  return chainId === POLYGON_MAINNET_CHAIN_ID;
}

/**
 * Loads deployments for the active chain:
 *   CHAIN_ID=137 -> deployments.mainnet.json (written by scripts/deploy-mainnet.sh)
 *   otherwise    -> deployments.json (written by scripts/deploy-fork.sh)
 */
export function loadDeployments(customPath?: string): PolyStripDeployments {
  const mainnet = !customPath && isMainnetChain();
  const target = customPath ?? path.join(SRC_DIR, mainnet ? "deployments.mainnet.json" : "deployments.json");
  if (!fs.existsSync(target)) {
    throw new Error(
      mainnet
        ? `Mainnet deployments file not found at ${target} (CHAIN_ID=137). Run ./scripts/deploy-mainnet.sh first, or unset CHAIN_ID for the local fork.`
        : `Deployments file not found at ${target}. Run ./scripts/deploy-fork.sh first.`
    );
  }
  const d = JSON.parse(fs.readFileSync(target, "utf8")) as PolyStripDeployments;
  if (mainnet && d.chainId !== POLYGON_MAINNET_CHAIN_ID) {
    throw new Error(`${target} has chainId ${d.chainId}, expected 137.`);
  }
  return d;
}

// ---------------------------------------------------------------------------
// Per-chain market + quote fixtures
// ---------------------------------------------------------------------------

export interface MarketFixture {
  id: string;
  title: string;
  conditionId: Hex;
  questionId: Hex;
  version: string;
  asset: string;
  strike: number;
  closeDate: string;
  expectedEndUnix: number;
}

export interface PairRef {
  legA: string;
  legB: string;
  trapClass?: string;
}

export interface QuestionFixtures {
  chainId: number;
  adapter: Address;
  creator: Address;
  markets: MarketFixture[];
  /** Honest Beat 2 pair. */
  cleanPair: PairRef;
  /** Beat 1 careless DATE_MISMATCH trap pair. */
  trapPair: PairRef;
  /** Optional backup pair (mainnet: Dec 7 ladder). */
  finalistPair?: PairRef;
  /** Optional early-settling pair (mainnet: Dec 5 ladder, closes 2026-12-05 17:00 UTC). */
  dec5Pair?: PairRef;
}

export interface PairQuote {
  conditionIdA: Hex;
  conditionIdB: Hex;
  /** 6-dec prices: 1_000_000 = $1.00 */
  askYesB: number;
  askNoA: number;
  bidYesB: number;
  bidNoA: number;
}

export interface QuoteFixtures {
  feeSchedule: { rate: number; exponent: number; takerOnly: boolean };
  pairs: Record<string, PairQuote>;
  capturedAt?: string;
  source?: string;
  snapshotBlock?: number;
}

export interface ChainFixtures {
  chainId: number;
  questions: QuestionFixtures;
  quotes: QuoteFixtures;
  /** Market lookup by fixture id; throws if missing. */
  market(id: string): MarketFixture;
  /** Quote lookup by (conditionIdA, conditionIdB); undefined if no snapshot. */
  quoteFor(conditionIdA: string, conditionIdB: string): PairQuote | undefined;
}

// Fork fixture files predate the pair keys; these mirror the Beat 1/2 pairs used on the fork.
const FORK_DEFAULT_PAIRS = {
  cleanPair: { legA: "eth-dec4-1800", legB: "eth-dec4-1600" },
  trapPair: { legA: "eth-dec5-1800-trap", legB: "eth-dec4-1600", trapClass: "DATE_MISMATCH" },
};

/**
 * Loads question + quote fixtures for a chain:
 *   137     -> fixtures/mainnet-questions.json + fixtures/mainnet-quotes.json
 *   other   -> fixtures/fork-questions.json + fixtures/fork-quotes.json
 */
export function loadChainFixtures(chainId: number = activeChainId()): ChainFixtures {
  const mainnet = isMainnetChain(chainId);
  const dir = path.join(SRC_DIR, "fixtures");
  const qFile = path.join(dir, mainnet ? "mainnet-questions.json" : "fork-questions.json");
  const pFile = path.join(dir, mainnet ? "mainnet-quotes.json" : "fork-quotes.json");
  if (!fs.existsSync(qFile)) throw new Error(`Fixture file not found: ${qFile}`);
  const rawQ = JSON.parse(fs.readFileSync(qFile, "utf8"));
  // A missing quote snapshot is tolerated (live quotes may still be fetched); quoteFor() then returns undefined.
  const quotes: QuoteFixtures = fs.existsSync(pFile)
    ? (JSON.parse(fs.readFileSync(pFile, "utf8")) as QuoteFixtures)
    : { feeSchedule: { rate: 0.01, exponent: 1, takerOnly: true }, pairs: {} };
  const questions: QuestionFixtures = {
    ...FORK_DEFAULT_PAIRS,
    ...rawQ,
    chainId: rawQ.chainId ?? chainId,
  };

  const byId = new Map(questions.markets.map((m) => [m.id, m]));
  return {
    chainId,
    questions,
    quotes,
    market(id: string) {
      const m = byId.get(id);
      if (!m) throw new Error(`Market fixture '${id}' not found in ${path.basename(qFile)}`);
      return m;
    },
    quoteFor(conditionIdA: string, conditionIdB: string) {
      const a = conditionIdA.toLowerCase();
      const b = conditionIdB.toLowerCase();
      return Object.values(quotes.pairs).find(
        (p) => p.conditionIdA.toLowerCase() === a && p.conditionIdB.toLowerCase() === b
      );
    },
  };
}
