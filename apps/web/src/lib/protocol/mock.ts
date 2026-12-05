import { keccak256, toHex, type Address, type Hex } from 'viem';
import fx from '@shared/fixtures/fork-quotes.json';
import deployments from '@shared/deployments.json';
import { permitTypes, unwindIntentTypes } from '@shared/abi/placeholders';
import * as M from '@shared/math';
import { demoTrader, polygonFork } from '../chain';
import { demoApi } from './demoClient';
import { mockHash } from './mockHash';
import { pairNames } from '../pairName';
import type {
  AgentInfo, AuditView, Balances, Edge, LegResolution, Leg, Protocol, ProtocolEvent, Quote, TxRef, VaultState, Witness,
} from './types';

const ONE = M.ONE;
const TRADER = (demoTrader?.address ?? '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266') as Address;
const AG = deployments.agents as Record<AgentInfo['role'], Address>;
const BOND = BigInt(fx.bondUsd) * ONE;
const CAP = BigInt(fx.capacityUsd) * ONE;
const WARM_AT_BOOT = 240;
const edgeIdOf = (key: string) => keccak256(toHex(`polystrip.edge:${key}`));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Event args are raw 6-dp integer strings, matching decoded contract logs in fork mode. */
const raw = (v: bigint) => v.toString();

// Optional persistence: an accidental refresh mid-demo keeps the mock state. Reset clears it.
const STORE_KEY = 'polystrip.mock.v2';
function save(s: State) {
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(s, (_k, v) => (typeof v === 'bigint' ? { $b: v.toString() } : v)));
  } catch {
    /* SSR or storage unavailable */
  }
}
function load(): State | null {
  try {
    const json = sessionStorage.getItem(STORE_KEY);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return json ? (JSON.parse(json, (_k, v: any) => (v && typeof v === 'object' && '$b' in v ? BigInt(v.$b) : v)) as State) : null;
  } catch {
    return null;
  }
}

type QKey = keyof typeof fx.questions;
const leg = (key: string): Leg => {
  const q = fx.questions[key as QKey];
  return { key, questionId: q.questionId as Hex, conditionId: q.conditionId as Hex, adapter: fx.adapter as Address, ancillaryData: q.ancillaryData };
};
const named = (a: Leg, b: Leg, fb: { label: string; plain: string }) => {
  const n = pairNames(a.ancillaryData, b.ancillaryData);
  return { label: n?.label ?? fb.label, plain: n?.plain ?? fb.plain };
};
const pairOf = (pairId: string) => {
  const p = fx.pairs.find((x) => x.id === pairId);
  if (!p) throw new Error(`unknown pair ${pairId}`);
  return p;
};

interface State {
  bootMs: number;
  warp: number;
  block: number;
  edges: Edge[];
  events: ProtocolEvent[];
  audits: Record<string, AuditView>;
  bal: Balances;
  vault: { senior: bigint; junior: bigint; sShares: bigint; jShares: bigint; idle: bigint; par: bigint };
  parByEdge: Record<string, bigint>;
  claimPerPair: Record<string, { spread: bigint; par: bigint }>;
  resolution: Record<string, LegResolution>;
  agents: Record<AgentInfo['role'], AgentInfo>;
  lender: { dropBps: bigint };
  nonce: number;
}

function initial(): State {
  const edges: Edge[] = fx.pairs.map((p): Edge => {
    const warming = !!(p as { warmingAtBoot?: boolean }).warmingAtBoot;
    const legA = leg(p.legA);
    const legB = leg(p.legB);
    return {
      id: edgeIdOf(p.id), pairId: p.id, quotePairId: p.id, asset: p.asset, ...named(legA, legB, p),
      legA, legB, proposer: AG.discovery, state: warming ? 'PROPOSED' : 'ACTIVE',
      warmupEnd: warming ? fx.capturedAt + WARM_AT_BOOT : fx.capturedAt - 3600,
      maxCapacityUsdc: warming ? 0n : CAP, usedCapacityUsdc: 0n, bond: BOND,
    };
  });
  const s: State = {
    bootMs: Date.now(), warp: 0, block: fx.forkBlock, edges, events: [], audits: {},
    bal: { usdc: 25n * ONE, native: 10n * 10n ** 18n, pSpread: {}, yesB: {}, noA: {} },
    vault: {
      senior: BigInt(fx.vaultSandbox.seniorUsd) * ONE, junior: BigInt(fx.vaultSandbox.juniorUsd) * ONE,
      sShares: BigInt(fx.vaultSandbox.seniorUsd) * ONE, jShares: BigInt(fx.vaultSandbox.juniorUsd) * ONE,
      idle: BigInt(fx.vaultSandbox.seniorUsd + fx.vaultSandbox.juniorUsd) * ONE, par: 0n,
    },
    parByEdge: {}, claimPerPair: {}, resolution: {},
    agents: {
      discovery: { role: 'discovery', address: AG.discovery, usdc: 50n * ONE, bondsStaked: BOND * BigInt(edges.length), earned: 0n, intentsFilled: 0 },
      hunter: { role: 'hunter', address: AG.hunter, usdc: 20n * ONE, bondsStaked: 0n, earned: 0n, intentsFilled: 0 },
      solver: { role: 'solver', address: AG.solver, usdc: 200n * ONE, bondsStaked: 0n, earned: 0n, intentsFilled: 0 },
    },
    lender: { dropBps: 0n }, nonce: 0,
  };
  edges.forEach((e) => {
    s.bal.yesB[e.id] = 100n * ONE;
    s.bal.noA[e.id] = 100n * ONE;
    s.bal.pSpread[e.id] = 0n;
  });
  // Pre-warm history in chronological order: older pairs proposed then activated, then today's proposals.
  const active = edges.filter((e) => e.state === 'ACTIVE');
  active.forEach((e) => emit(s, 'EdgeProposed', { edgeId: e.id, proposer: e.proposer, bond: raw(BOND) }, mockHash('prewarm'), fx.capturedAt - 3600 - fx.warmupSeconds));
  active.forEach((e) => emit(s, 'EdgeActivated', { edgeId: e.id, maxCapacityUsdc: raw(CAP) }, mockHash('prewarm'), fx.capturedAt - 3600));
  edges
    .filter((e) => e.state === 'PROPOSED')
    .forEach((e) => emit(s, 'EdgeProposed', { edgeId: e.id, proposer: e.proposer, bond: raw(BOND) }, mockHash('prewarm'), fx.capturedAt));
  // Pre-warmed stress position (mirrors the Anvil state dump).
  const stress = edges.find((e) => e.pairId === fx.stress.pairId)!;
  doStrip(s, stress, BigInt(fx.stress.prewarmedPairs) * ONE, BigInt(fx.capturedAt), mockHash('prewarm-strip'));
  return s;
}

function emit(s: State, name: string, args: Record<string, string>, tx: string, ts?: number) {
  s.block += 1;
  s.events.push({ block: s.block, ts: ts ?? clockOf(s), name, args, tx });
  return s.block;
}
const clockOf = (s: State) => fx.capturedAt + Math.floor((Date.now() - s.bootMs) / 1000) + s.warp;
const ref = (s: State, label: string, hash: string): TxRef => ({ label, hash, block: s.block });

function quoteFor(pairId: string): Quote {
  const p = pairOf(pairId);
  return { pairId: p.id, label: p.label, askYesB: BigInt(p.askYesB), askNoA: BigInt(p.askNoA), tMax: BigInt(p.tMax), source: 'fixture' };
}
const previewAt = (pairId: string, amount: bigint, now: bigint) =>
  M.previewStrip(amount, quoteFor(pairId).tMax, now, BigInt(fx.rAnnualBps), BigInt(fx.feeBps));

function doStrip(s: State, e: Edge, amount: bigint, now: bigint, hash: string) {
  const { advance } = previewAt(e.pairId, amount, now);
  if (advance > s.vault.idle) throw new Error('Vault idle buffer too small');
  if ((s.bal.yesB[e.id] ?? 0n) < amount || (s.bal.noA[e.id] ?? 0n) < amount) throw new Error('Not enough YES(B)/NO(A)');
  if (e.usedCapacityUsdc + amount > e.maxCapacityUsdc) throw new Error('Edge capacity reached');
  s.vault.idle -= advance;
  s.vault.par += amount;
  e.usedCapacityUsdc += amount;
  // TODO(abi): mock credits strip carry to Junior; the contract waterfall is authoritative in fork mode.
  s.vault.junior += amount - advance;
  s.parByEdge[e.id] = (s.parByEdge[e.id] ?? 0n) + amount;
  s.bal.yesB[e.id] -= amount;
  s.bal.noA[e.id] -= amount;
  s.bal.pSpread[e.id] = (s.bal.pSpread[e.id] ?? 0n) + amount;
  s.bal.usdc += advance;
  emit(s, 'Stripped', { edgeId: e.id, trader: TRADER, amount: raw(amount), advance: raw(advance) }, hash);
  return advance;
}

const datesIn = (text: string) => text.match(/on ([A-Z][a-z]+ \d{1,2}, \d{4})/)?.[1] ?? '';
const strikeIn = (text: string) => text.match(/higher than (\$[\d,]+)/)?.[1] ?? '';

function buildWitness(e: Edge): Witness {
  const dA = datesIn(e.legA.ancillaryData);
  const dB = datesIn(e.legB.ancillaryData);
  // Noon ET = 17:00 UTC in December.
  const iso = (d: string) => new Date(`${d} 17:00:00 UTC`).toISOString();
  const body = {
    schema: 'polystrip.witness.v1' as const,
    edgeId: e.id,
    trapClass: 'DATE_MISMATCH' as const,
    legs: { A: { questionId: e.legA.questionId, resolvesAt: iso(dA) }, B: { questionId: e.legB.questionId, resolvesAt: iso(dB) } },
    counterexample: {
      world: `ETH/USDT closes at or below ${strikeIn(e.legB.ancillaryData)} on ${dB}, then above ${strikeIn(e.legA.ancillaryData)} on ${dA}`,
      A: 'YES' as const, B: 'NO' as const, implicationHolds: false,
    },
  };
  return { ...body, witnessHash: keccak256(toHex(JSON.stringify(body))) };
}

export function createMockProtocol(): Protocol {
  let s = load() ?? initial();
  const subs = new Set<() => void>();
  const notify = () => {
    save(s);
    subs.forEach((f) => f());
  };
  const edge = (id: Hex) => {
    const e = s.edges.find((x) => x.id === id);
    if (!e) throw new Error('unknown edge');
    return e;
  };
  const now = () => BigInt(clockOf(s));
  // Unchallenged edges activate once warmup ends (keeper behaviour on the fork).
  const tick = () => {
    const t = clockOf(s);
    let changed = false;
    for (const e of s.edges) {
      if (e.state !== 'PROPOSED' || t < e.warmupEnd) continue;
      e.state = 'ACTIVE';
      e.maxCapacityUsdc = CAP;
      s.bal.yesB[e.id] ??= 100n * ONE;
      s.bal.noA[e.id] ??= 100n * ONE;
      s.bal.pSpread[e.id] ??= 0n;
      emit(s, 'EdgeActivated', { edgeId: e.id, maxCapacityUsdc: raw(CAP) }, mockHash('activate'));
      changed = true;
    }
    if (changed) save(s);
  };

  const vaultView = (): VaultState => {
    const total = s.vault.senior + s.vault.junior;
    return {
      seniorAssets: s.vault.senior, juniorAssets: s.vault.junior, idleUsdc: s.vault.idle, totalOutstandingPar: s.vault.par,
      utilizationBps: total === 0n ? 0n : M.mulDiv(total - s.vault.idle, M.BPS, total),
      seniorSharePrice: M.sharePrice(s.vault.senior, s.vault.sShares),
      juniorSharePrice: M.sharePrice(s.vault.junior, s.vault.jShares),
    };
  };

  const p: Protocol = {
    mode: 'mock',
    trader: TRADER,
    params: async () => ({ now: now(), rAnnualBps: BigInt(fx.rAnnualBps), feeBps: BigInt(fx.feeBps), solverFeeBps: BigInt(fx.solverFeeBps), block: s.block }),
    listEdges: async () => {
      tick();
      return s.edges.map((e) => ({ ...e }));
    },
    getQuotes: async () => fx.pairs.map((x) => quoteFor(x.id)),
    previewStrip: async (edgeId, amount) => ({ ...previewAt(edge(edgeId).pairId, amount, now()), source: 'fixture' }),
    getBalances: async () => structuredClone(s.bal),
    getVault: async () => vaultView(),
    getAgents: async () => Object.values(s.agents).map((a) => ({ ...a })),
    getEvents: async () => {
      tick();
      return [...s.events];
    },
    getAudit: async (edgeId) => s.audits[edgeId] ?? { edgeId },
    getLending: async () => {
      const { collateralUsd, leverage, liqLtvBps } = fx.stress.lender;
      const m = M.lendingModel(BigInt(collateralUsd) * ONE, BigInt(leverage), s.lender.dropBps, BigInt(liqLtvBps));
      return { ltvBps: m.ltvBps, isLiquidated: m.liquidated, collateralValue: m.value };
    },
    getResolution: async (edgeId) => s.resolution[edgeId] ?? { settled: false },
    getHookStatus: async () => {
      const tvl = s.vault.senior + s.vault.junior;
      const utilBps = tvl === 0n ? 0n : (s.vault.par * 10_000n) / tvl;
      const u = Number(utilBps);
      const feePips =
        u <= 5000 ? 500 : u <= 8500 ? Math.round(500 + ((u - 5000) * 9500) / 3500) : Math.min(50_000, Math.round(10_000 + ((u - 8500) * 40_000) / 1500));
      return {
        utilizationBps: utilBps,
        feePips,
        hookAddress: '0x1B15c1c5014FAC9b82A622ff773Db8b7d53F4080' as Address,
        poolManager: '0x67366782805870060151383F4BbFF9daB53e5cD6' as Address,
        sPolyBalance: 10n * 10n ** 12n,
      };
    },

    async strip(edgeId, amount, minOut) {
      await sleep(700);
      const e = edge(edgeId);
      if (e.state !== 'ACTIVE') throw new Error(`Edge is ${e.state}`);
      if (previewAt(e.pairId, amount, now()).advance < minOut) throw new Error('Slippage: advance < minOut');
      const hash = mockHash('strip');
      doStrip(s, e, amount, now(), hash);
      notify();
      return ref(s, 'strip', hash);
    },

    async unwind(edgeId, spreadAmount, minUsdcOut) {
      const e = edge(edgeId);
      if ((s.bal.pSpread[edgeId] ?? 0n) < spreadAmount) throw new Error('Not enough pSpread');
      const nativeBefore = s.bal.native;
      const deadline = now() + 600n;
      if (demoTrader) {
        // Real EIP-712 signatures from the Anvil demo signer — only valid on chain 31337.
        const domain = { name: 'PolyStrip IntentUnwindRouter', version: '1', chainId: polygonFork.id, verifyingContract: deployments.IntentUnwindRouter as Address };
        await demoTrader.signTypedData({ domain, types: unwindIntentTypes, primaryType: 'UnwindIntent', message: { trader: TRADER, edgeId, spreadAmount, minUsdcOut, deadline, nonce: BigInt(s.nonce) } });
        await demoTrader.signTypedData({ domain: { ...domain, name: 'pSpread' }, types: permitTypes, primaryType: 'Permit', message: { owner: TRADER, spender: deployments.IntentUnwindRouter as Address, value: spreadAmount, nonce: BigInt(s.nonce), deadline } });
      }
      s.nonce += 1;
      await sleep(1400); // solver picks up the intent
      const q = quoteFor(e.pairId);
      const out = M.unwindQuote(spreadAmount, M.pairCost(q.askYesB, q.askNoA), BigInt(fx.solverFeeBps));
      if (out < minUsdcOut) throw new Error('Solver quote below minUsdcOut');
      const gross = M.unwindQuote(spreadAmount, M.pairCost(q.askYesB, q.askNoA), 0n);
      s.bal.pSpread[edgeId] -= spreadAmount;
      s.bal.usdc += out;
      s.agents.solver.usdc -= out;
      s.agents.solver.intentsFilled += 1;
      s.agents.solver.earned += gross - out;
      const hash = mockHash('fillUnwind');
      // TODO(abi): IntentUnwindRouter event name not yet committed; logged under the function name.
      emit(s, 'fillUnwind', { edgeId, trader: TRADER, solver: AG.solver, spread: raw(spreadAmount), usdcOut: raw(out) }, hash);
      notify();
      return { tx: ref(s, 'fillUnwind (sent by Solver)', hash), usdcOut: out, nativeBefore, nativeAfter: s.bal.native };
    },

    async signUnwind(edgeId, spreadAmount, minUsdcOut) {
      if (minUsdcOut <= 0n) throw new Error('Refusing to sign an unwind intent with minUsdcOut = 0');
      await sleep(600);
      const deadline = now() + 600n;
      return {
        intent: { trader: TRADER, edgeId, spreadAmount: raw(spreadAmount), minUsdcOut: raw(minUsdcOut), deadline: deadline.toString(), nonce: String(s.nonce) },
        intentSig: `0x${'00'.repeat(65)}` as Hex,
        permit: { deadline: deadline.toString() },
        permitSig: `0x${'00'.repeat(65)}` as Hex,
        chainId: polygonFork.id,
        router: deployments.IntentUnwindRouter as Address,
      };
    },

    async claimSpread(edgeId) {
      await sleep(600);
      const c = s.claimPerPair[edgeId];
      if (!c) throw new Error('Edge not settled');
      const bal = s.bal.pSpread[edgeId] ?? 0n;
      const amt = c.par === 0n ? 0n : M.mulDiv(bal, c.spread, c.par);
      s.bal.pSpread[edgeId] = 0n;
      s.bal.usdc += amt;
      s.resolution[edgeId] = { ...s.resolution[edgeId], claimed: amt };
      const hash = mockHash('claimSpread');
      emit(s, 'SpreadClaimed', { edgeId, trader: TRADER, amount: raw(amt) }, hash);
      notify();
      return ref(s, 'claimSpread', hash);
    },

    async swapSeniorToUsdc(amountUsdc) {
      await sleep(700);
      const hash = mockHash('v4Swap');
      s.bal.usdc += amountUsdc;
      emit(s, 'V4DynamicFeeSwap', { trader: TRADER, amountUsdc: raw(amountUsdc) }, hash);
      notify();
      return ref(s, 'v4 swap (sPolyUSDC → USDC.e)', hash);
    },

    demo: {
      async carelessProposal() {
        const r = await demoApi.carelessProposal();
        const n = s.edges.filter((e) => e.pairId === fx.careless.id).length;
        const legA = leg(fx.careless.legA);
        const legB = leg(fx.careless.legB);
        const e: Edge = {
          id: edgeIdOf(`${fx.careless.id}#${n}`), pairId: fx.careless.id, quotePairId: fx.careless.quotePairId,
          asset: fx.careless.asset, ...named(legA, legB, fx.careless),
          legA, legB, proposer: AG.discovery, state: 'PROPOSED',
          warmupEnd: clockOf(s) + fx.warmupSeconds, maxCapacityUsdc: 0n, usedCapacityUsdc: 0n, bond: BOND,
        };
        s.edges.unshift(e);
        s.agents.discovery.usdc -= BOND;
        s.agents.discovery.bondsStaked += BOND;
        emit(s, 'EdgeProposed', { edgeId: e.id, proposer: AG.discovery, bond: raw(BOND), legA: e.legA.questionId, legB: e.legB.questionId }, r.txs[0]?.hash ?? mockHash('propose'));
        notify();
        return { ...r, data: { edgeId: e.id } };
      },
      async hunterAudit(edgeId) {
        const r = await demoApi.hunterAudit(edgeId);
        const e = edge(edgeId);
        const witness = buildWitness(e);
        const [challengeTx, rulingTx, slashTx] = r.txs;
        e.state = 'CHALLENGED';
        e.evidenceHash = witness.witnessHash;
        emit(s, 'EdgeChallenged', { edgeId, challenger: AG.hunter, witnessHash: witness.witnessHash }, challengeTx.hash);
        s.audits[edgeId] = { edgeId, witness };
        notify();
        await sleep(1100);
        e.state = 'REJECTED';
        emit(s, 'EdgeRejected', { edgeId, proposer: e.proposer, challenger: AG.hunter, slashed: raw(BOND) }, slashTx.hash);
        s.agents.discovery.bondsStaked -= BOND;
        s.agents.hunter.usdc += BOND;
        s.agents.hunter.earned += BOND;
        // Bond readout is derived from events, not typed in.
        const rejected = s.events.filter((x) => x.name === 'EdgeRejected' && x.args.edgeId === edgeId);
        const slashed = rejected.reduce((acc, x) => acc + BigInt(x.args.slashed), 0n);
        const deltaFor = (acct: string) =>
          rejected.some((x) => x.args.proposer === acct) ? -slashed : rejected.some((x) => x.args.challenger === acct) ? slashed : 0n;
        s.audits[edgeId] = {
          edgeId, witness,
          bond: {
            proposer: e.proposer, hunter: AG.hunter, proposerDelta: deltaFor(e.proposer), hunterDelta: deltaFor(AG.hunter),
            txs: [ref(s, 'challenge', challengeTx.hash), ref(s, 'ruling', rulingTx.hash), ref(s, 'slash', slashTx.hash)],
          },
        };
        notify();
        return r;
      },
      async cleanEdge(pairId) {
        const r = await demoApi.cleanEdge(pairId);
        const pq = pairOf(pairId);
        const n = s.edges.filter((e) => e.pairId === pairId).length;
        const legA = leg(pq.legA);
        const legB = leg(pq.legB);
        const e: Edge = {
          id: edgeIdOf(`${pairId}#${n}`), pairId, quotePairId: pairId, asset: pq.asset, ...named(legA, legB, pq),
          legA, legB, proposer: AG.discovery, state: 'PROPOSED',
          warmupEnd: clockOf(s) + fx.warmupSeconds, maxCapacityUsdc: 0n, usedCapacityUsdc: 0n, bond: BOND,
        };
        s.edges.unshift(e);
        s.agents.discovery.usdc -= BOND;
        s.agents.discovery.bondsStaked += BOND;
        emit(s, 'EdgeProposed', { edgeId: e.id, proposer: AG.discovery, bond: raw(BOND) }, r.txs[0].hash);
        notify();
        await sleep(900);
        s.warp += fx.warmupSeconds + 1; // evm_increaseTime
        e.state = 'ACTIVE';
        e.maxCapacityUsdc = CAP;
        s.bal.yesB[e.id] = 100n * ONE;
        s.bal.noA[e.id] = 100n * ONE;
        s.bal.pSpread[e.id] = 0n;
        emit(s, 'EdgeActivated', { edgeId: e.id, maxCapacityUsdc: raw(CAP) }, r.txs[1].hash);
        notify();
        return r;
      },
      async resolve(edgeId, legName, payouts) {
        const r = await demoApi.resolve(edgeId, legName, payouts);
        const e = edge(edgeId);
        const res = (s.resolution[edgeId] ??= { settled: false });
        res[legName] = [BigInt(payouts[0]), BigInt(payouts[1])] as const;
        const l = legName === 'A' ? e.legA : e.legB;
        emit(s, 'ConditionResolution', { edgeId, conditionId: l.conditionId, leg: legName, payouts: `[${payouts.join(',')}]` }, r.txs[0].hash);
        notify();
        return r;
      },
      async settle(edgeId) {
        const r = await demoApi.settle(edgeId);
        const res = s.resolution[edgeId];
        if (!res?.A || !res?.B) throw new Error('Resolve both legs first');
        const par = s.parByEdge[edgeId] ?? 0n;
        const out = M.settle(par, res.A, res.B);
        s.vault.idle += out.senior;
        s.vault.par -= par;
        const after = M.applyLoss(s.vault.senior, s.vault.junior, out.juniorShortfall);
        s.vault.senior = after.senior;
        s.vault.junior = after.junior;
        s.parByEdge[edgeId] = 0n;
        s.claimPerPair[edgeId] = { spread: out.spread, par };
        res.settled = true;
        const e = edge(edgeId);
        e.state = 'SETTLED';
        e.usedCapacityUsdc = 0n;
        emit(s, 'Settled', { edgeId, realized: raw(out.realized), senior: raw(out.senior), juniorShortfall: raw(out.juniorShortfall) }, r.txs[0].hash);
        emit(s, 'EdgeSettled', { edgeId }, r.txs[0].hash);
        notify();
        return r;
      },
      async crash(pct) {
        const r = await demoApi.crash(pct);
        s.lender.dropBps = BigInt(Math.round(pct * 100));
        emit(s, 'PriceSet', { dropPct: String(pct) }, r.txs[0].hash);
        const { collateralUsd, leverage, liqLtvBps } = fx.stress.lender;
        const m = M.lendingModel(BigInt(collateralUsd) * ONE, BigInt(leverage), s.lender.dropBps, BigInt(liqLtvBps));
        if (m.liquidated) emit(s, 'Liquidated', { ltvBps: m.ltvBps.toString() }, r.txs[1]?.hash ?? r.txs[0].hash);
        notify();
        return r;
      },
      async reset() {
        const r = await demoApi.reset();
        s = initial();
        notify();
        return r;
      },
    },
    subscribe(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
  };
  return p;
}
