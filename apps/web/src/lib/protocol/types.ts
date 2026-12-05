import type { Address, Hex } from 'viem';
import type { Payouts, StripPreview } from '@shared/math';

export type EdgeState = 'PROPOSED' | 'CHALLENGED' | 'ACTIVE' | 'REJECTED' | 'FROZEN' | 'SETTLED';
export type Source = 'onchain' | 'fixture' | 'event';
/** 'fork' = Anvil 31337, 'mainnet' = live Polygon 137. */
export type Mode = 'mock' | 'fork' | 'mainnet';

export interface Leg {
  key: string;
  questionId: Hex;
  conditionId: Hex;
  adapter: Address;
  ancillaryData: string;
}

export interface Edge {
  id: Hex;
  pairId: string;
  /** Pair whose quotes price this edge (differs only for the careless duplicate). */
  quotePairId: string;
  asset: string;
  label: string;
  /** "A ⇒ B" in plain words. */
  plain: string;
  legA: Leg;
  legB: Leg;
  proposer: Address;
  state: EdgeState;
  warmupEnd: number;
  maxCapacityUsdc: bigint;
  usedCapacityUsdc: bigint;
  bond: bigint;
  evidenceHash?: Hex;
}

export interface Quote {
  pairId: string;
  label: string;
  askYesB: bigint;
  askNoA: bigint;
  tMax: bigint;
  source: Source;
}

export interface MarketParams {
  now: bigint;
  rAnnualBps: bigint;
  feeBps: bigint;
  solverFeeBps: bigint;
  block: number;
}

export interface TxRef {
  label: string;
  hash: string; // mock hashes are prefixed `mock:`
  block: number;
}

export interface ProtocolEvent {
  block: number;
  ts: number;
  name: string;
  args: Record<string, string>;
  tx: string;
}

export interface Witness {
  schema: 'polystrip.witness.v1';
  edgeId: Hex;
  trapClass: 'DATE_MISMATCH';
  legs: Record<'A' | 'B', { questionId: Hex; resolvesAt: string }>;
  counterexample: { world: string; A: 'YES' | 'NO'; B: 'YES' | 'NO'; implicationHolds: boolean };
  witnessHash: Hex;
}

export interface BondReadout {
  proposer: Address;
  hunter: Address;
  proposerDelta: bigint;
  hunterDelta: bigint;
  txs: TxRef[];
}

export interface AuditView {
  edgeId: Hex;
  witness?: Witness;
  bond?: BondReadout;
}

export interface Balances {
  usdc: bigint;
  native: bigint; // wei
  pSpread: Record<string, bigint>; // by edgeId
  yesB: Record<string, bigint>;
  noA: Record<string, bigint>;
}

export interface VaultState {
  seniorAssets: bigint;
  juniorAssets: bigint;
  idleUsdc: bigint;
  totalOutstandingPar: bigint;
  utilizationBps: bigint;
  seniorSharePrice: bigint; // convertToAssets(1e6), 6-dp
  juniorSharePrice: bigint;
}

export interface AgentInfo {
  role: 'discovery' | 'hunter' | 'solver';
  address: Address;
  usdc: bigint;
  bondsStaked: bigint;
  earned: bigint;
  intentsFilled: number;
}

export interface LendingState {
  ltvBps: bigint;
  isLiquidated: boolean;
  collateralValue: bigint;
}

/** Live CTF / UmaCtfAdapter status for one leg (shown on /strip). */
export interface LegStatus {
  conditionId: Hex;
  questionId?: Hex;
  /** CTF.payoutDenominator(conditionId): 0 = unresolved. */
  payoutDenominator: bigint;
  /** Expected resolution time (unix seconds) from the registry edge (expectedEndA/B). */
  expectedEnd?: number;
  /** UmaCtfAdapter.questions(questionId).resolved / .paused, when the question is known. */
  adapterResolved?: boolean;
  adapterPaused?: boolean;
}

export interface LegResolution {
  A?: Payouts;
  B?: Payouts;
  settled: boolean;
  claimed?: bigint;
  legs?: { A: LegStatus; B: LegStatus };
}

export interface UnwindResult {
  tx: TxRef;
  usdcOut: bigint;
  nativeBefore: bigint;
  nativeAfter: bigint;
}

/** Trader-signed gasless exit (the hosted app holds no solver key on mainnet; see solverIntentJson). */
export interface SignedUnwind {
  intent: { trader: Address; edgeId: Hex; spreadAmount: string; minUsdcOut: string; deadline: string; nonce: string };
  intentSig: Hex;
  permit: { deadline: string };
  permitSig: Hex;
  chainId: number;
  router: Address;
}

export interface HookStatus {
  utilizationBps: bigint;
  feePips: number; // 500 = 0.05%, 10000 = 1.00%, 50000 = 5.00%
  hookAddress: Address;
  poolManager: Address;
  sPolyBalance: bigint; // 12-dec sPolyUSDC
}

export interface DemoResponse {
  mode: Mode;
  txs: TxRef[];
  data?: Record<string, unknown>;
}

export interface Protocol {
  mode: Mode;
  trader: Address;
  // reads
  params(): Promise<MarketParams>;
  listEdges(): Promise<Edge[]>;
  getQuotes(): Promise<Quote[]>;
  previewStrip(edgeId: Hex, amount: bigint): Promise<StripPreview & { source: Source }>;
  getBalances(): Promise<Balances>;
  getVault(): Promise<VaultState>;
  getAgents(): Promise<AgentInfo[]>;
  getEvents(): Promise<ProtocolEvent[]>;
  getAudit(edgeId: Hex): Promise<AuditView>;
  getLending(): Promise<LendingState>;
  getResolution(edgeId: Hex): Promise<LegResolution>;
  getHookStatus(): Promise<HookStatus>;
  // trader writes (fork: demo signer; mainnet: connected wallet)
  strip(edgeId: Hex, amount: bigint, minOut: bigint): Promise<TxRef>;
  /** Fork only: sign + have the server Solver fill. Throws on mainnet. */
  unwind(edgeId: Hex, spreadAmount: bigint, minUsdcOut: bigint): Promise<UnwindResult>;
  /** Sign UnwindIntent + ERC20Permit in the wallet without submitting (mainnet: hand JSON to the Solver CLI). */
  signUnwind(edgeId: Hex, spreadAmount: bigint, minUsdcOut: bigint): Promise<SignedUnwind>;
  claimSpread(edgeId: Hex): Promise<TxRef>;
  swapSeniorToUsdc(amountUsdc: bigint): Promise<TxRef>;
  // demo actions: fork -> /api/demo/*; mainnet -> settle is wallet-signed, the rest are fork-only and throw
  demo: {
    carelessProposal(): Promise<DemoResponse>;
    hunterAudit(edgeId: Hex): Promise<DemoResponse>;
    cleanEdge(pairId: string): Promise<DemoResponse>;
    resolve(edgeId: Hex, leg: 'A' | 'B', payouts: [number, number]): Promise<DemoResponse>;
    settle(edgeId: Hex): Promise<DemoResponse>;
    crash(pct: number): Promise<DemoResponse>;
    reset(): Promise<DemoResponse>;
  };
  subscribe(cb: () => void): () => void;
}
