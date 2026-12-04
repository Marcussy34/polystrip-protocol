import { decodeEventLog, hexToString, parseAbi, zeroHash, type Abi, type Address, type Hex, type Log } from 'viem';
import {
  CREDIT_VAULT_ABI,
  CTF_ABI,
  ERC20_ABI,
  REGISTRY_ABI,
  UMA_CTF_ADAPTER_ABI,
  UNWIND_ROUTER_ABI,
  UTILIZATION_FEE_HOOK_ABI,
  VAULT_ABI,
} from '@polystrip/shared/src/abis';
import deployments from '@deployments';
import fx from '@shared/fixtures/fork-quotes.json';
import { demoTrader, polygonFork, publicClient, traderWallet } from '../chain';
import { demoApi } from './demoClient';
import { pairNames } from '../pairName';
import type {
  AgentInfo,
  AuditView,
  Balances,
  Edge,
  EdgeState,
  HookStatus,
  LegResolution,
  Protocol,
  ProtocolEvent,
  Quote,
  TxRef,
  Witness,
} from './types';

// Exact ImplicationRegistry.EdgeState enum mapping
const SOLIDITY_EDGE_STATES: EdgeState[] = [
  'PROPOSED', // 0 = NONE (fallback)
  'PROPOSED', // 1 = PROPOSED
  'CHALLENGED', // 2 = CHALLENGED
  'ACTIVE', // 3 = ACTIVE
  'FROZEN', // 4 = FROZEN
  'FROZEN', // 5 = CLOSED
  'SETTLED', // 6 = SETTLED
  'REJECTED', // 7 = REJECTED
];

const EXTRA_VAULT_ABI = parseAbi([
  'function edgeStates(bytes32 edgeId) view returns (address spreadToken, uint256 outstandingPar, uint256 outstandingAdvance, uint256 sweptUsdc, uint256 spreadPayoutPerShare, bool earlyFloorRepaid, bool settled, bool legASwept, bool legBSwept)',
  'event Stripped(bytes32 indexed edgeId, address indexed trader, uint256 amount, uint256 advanceUsdc, uint256 discount, uint256 feeUsdc)',
  'event Recombined(bytes32 indexed edgeId, address indexed payer, address indexed receiver, uint256 amount)',
  'event EarlySwept(bytes32 indexed edgeId, bytes32 indexed conditionId, uint256 usdcRedeemed)',
  'event Settled(bytes32 indexed edgeId, uint256 pRealized, uint256 seniorPayout, uint256 juniorShortfall, uint256 spreadPayout)',
  'event SpreadClaimed(bytes32 indexed edgeId, address indexed holder, uint256 amount, uint256 usdcOut)',
]);

const EXTRA_REGISTRY_ABI = parseAbi([
  'event EdgeFrozen(bytes32 indexed edgeId, address indexed challenger, bytes32 witnessHash, bytes32 arbitrationId)',
  'event EdgeSettled(bytes32 indexed edgeId)',
]);

const EXTRA_ROUTER_ABI = parseAbi([
  'event UnwindFilled(address indexed trader, address indexed solver, bytes32 indexed edgeId, uint256 spreadAmount, uint256 usdcToTrader, uint256 nonce)',
]);

const EXTRA_CTF_ABI = parseAbi([
  'function isApprovedForAll(address owner, address operator) view returns (bool)',
]);

const ERC4626_ABI = parseAbi(['function convertToAssets(uint256 shares) view returns (uint256)']);

const MOCK_LENDING_ABI = parseAbi([
  'function markPriceUsdc() view returns (uint256)',
  'function currentLtvBps(address borrower) view returns (uint256)',
  'function loans(address borrower) view returns (uint256 collateralShares, uint256 debtUsdc, bool liquidated)',
]);

const UNWIND_INTENT_TYPES = {
  UnwindIntent: [
    { name: 'trader', type: 'address' },
    { name: 'edgeId', type: 'bytes32' },
    { name: 'spreadAmount', type: 'uint256' },
    { name: 'minUsdcOut', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
  ],
} as const;

const PERMIT_TYPES = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

const D = deployments as {
  chainId: number;
  forkBlock: number;
  usdcE: Address;
  ctf: Address;
  umaCtfAdapter: Address;
  uniswapV4PoolManager: Address;
  utilizationFeeHook: Address;
  v4SwapRouter: Address;
  implicationRegistry: Address;
  polyStripVault: Address;
  tranchedCreditVault: Address;
  sPolyUSDC: Address;
  jPolyUSDC: Address;
  intentUnwindRouter: Address;
  mockLendingVault: Address;
  discoveryAgent: Address;
  hunterAgent: Address;
  solverAgent: Address;
  trader: Address;
};

const FROM_BLOCK = BigInt(D.forkBlock ?? fx.forkBlock);

const questionByCondition = Object.fromEntries(
  Object.entries(fx.questions).map(([key, q]) => [q.conditionId.toLowerCase(), { key, questionId: q.questionId as Hex }]),
);

const logSources: { address: Address; abi: Abi }[] = [
  { address: D.implicationRegistry, abi: [...REGISTRY_ABI, ...EXTRA_REGISTRY_ABI] as Abi },
  { address: D.polyStripVault, abi: [...VAULT_ABI, ...EXTRA_VAULT_ABI] as Abi },
  { address: D.intentUnwindRouter, abi: [...UNWIND_ROUTER_ABI, ...EXTRA_ROUTER_ABI] as Abi },
];

async function readLogs(): Promise<ProtocolEvent[]> {
  const out: ProtocolEvent[] = [];
  for (const src of logSources) {
    const logs: Log[] = await publicClient.getLogs({ address: src.address, fromBlock: FROM_BLOCK });
    for (const log of logs) {
      try {
        const ev = decodeEventLog({ abi: src.abi, data: log.data, topics: log.topics });
        const args = Object.fromEntries(
          Object.entries((ev.args ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
        );
        out.push({
          block: Number(log.blockNumber),
          ts: 0,
          name: ev.eventName ?? 'Unknown',
          args,
          tx: log.transactionHash ?? '',
        });
      } catch {
        /* ignore non-matching topics */
      }
    }
  }
  const blocks = [...new Set(out.map((e) => e.block))];
  const ts = new Map(
    await Promise.all(
      blocks.map(async (b) => [b, Number((await publicClient.getBlock({ blockNumber: BigInt(b) })).timestamp)] as const),
    ),
  );
  return out.map((e) => ({ ...e, ts: ts.get(e.block) ?? 0 })).sort((a, b) => a.block - b.block);
}

async function wait(hash: Hex, label: string): Promise<TxRef> {
  const r = await publicClient.waitForTransactionReceipt({ hash });
  return { label, hash, block: Number(r.blockNumber) };
}

function requireSigner() {
  if (!traderWallet || !demoTrader) throw new Error('NEXT_PUBLIC_DEMO_TRADER_KEY is not set');
  return { wallet: traderWallet, account: demoTrader };
}

export function createForkProtocol(): Protocol {
  const subs = new Set<() => void>();
  const notify = () => subs.forEach((f) => f());
  const witnesses: Record<string, Witness> = {};
  const trader = (demoTrader?.address ?? D.trader) as Address;

  const quoteForPair = (pairId: string): Quote => {
    const p = fx.pairs.find((x) => x.id === pairId) ?? fx.pairs[0];
    return {
      pairId: p.id,
      label: p.label,
      askYesB: BigInt(p.askYesB),
      askNoA: BigInt(p.askNoA),
      tMax: BigInt(p.tMax),
      source: 'fixture',
    };
  };

  async function readLeg(conditionId: Hex) {
    const q = questionByCondition[conditionId.toLowerCase()];
    const questionId = q?.questionId ?? conditionId;
    const res = await publicClient.readContract({
      address: D.umaCtfAdapter,
      abi: UMA_CTF_ADAPTER_ABI,
      functionName: 'questions',
      args: [questionId],
    });
    // Real Polygon UmaCtfAdapter.questions() returns 12 fields; index 11 is bytes ancillaryData
    const text = hexToString(res[11] as Hex);
    return { key: q?.key ?? conditionId, questionId, conditionId, adapter: D.umaCtfAdapter, ancillaryData: text };
  }

  async function listEdges(): Promise<Edge[]> {
    const count = await publicClient.readContract({
      address: D.implicationRegistry,
      abi: REGISTRY_ABI,
      functionName: 'getEdgeCount',
    });
    const ids = await Promise.all(
      Array.from({ length: Number(count) }, (_, i) =>
        publicClient.readContract({
          address: D.implicationRegistry,
          abi: REGISTRY_ABI,
          functionName: 'edgeIds',
          args: [BigInt(i)],
        }),
      ),
    );
    return Promise.all(
      [...ids].reverse().map(async (id) => {
        const [edgeData, vaultState] = await Promise.all([
          publicClient.readContract({
            address: D.implicationRegistry,
            abi: REGISTRY_ABI,
            functionName: 'getEdge',
            args: [id],
          }),
          publicClient.readContract({
            address: D.polyStripVault,
            abi: EXTRA_VAULT_ABI,
            functionName: 'edgeStates',
            args: [id],
          }),
        ]);
        const [legA, legB] = await Promise.all([readLeg(edgeData.conditionIdA), readLeg(edgeData.conditionIdB)]);
        const pair = fx.pairs.find((p) => p.legA === legA.key && p.legB === legB.key);
        const names = pairNames(legA.ancillaryData, legB.ancillaryData);
        return {
          id,
          pairId: pair?.id ?? fx.careless.id,
          quotePairId: pair?.id ?? fx.careless.quotePairId,
          asset: pair?.asset ?? fx.careless.asset,
          label: names?.label ?? pair?.label ?? fx.careless.label,
          plain: names?.plain ?? pair?.plain ?? fx.careless.plain,
          legA,
          legB,
          proposer: edgeData.proposer,
          state: SOLIDITY_EDGE_STATES[edgeData.state] ?? 'PROPOSED',
          warmupEnd: Number(edgeData.warmupEnd),
          maxCapacityUsdc: edgeData.maxCapacityUsdc,
          usedCapacityUsdc: vaultState[1], // outstandingPar
          bond: edgeData.proposalBondLocked > 0n ? edgeData.proposalBondLocked : 5_000_000n,
          evidenceHash: edgeData.evidenceHash,
        } satisfies Edge;
      }),
    );
  }

  async function now() {
    return (await publicClient.getBlock()).timestamp;
  }

  const p: Protocol = {
    mode: 'fork',
    trader,
    async params() {
      const b = await publicClient.getBlock();
      return {
        now: b.timestamp,
        rAnnualBps: BigInt(fx.rAnnualBps),
        feeBps: BigInt(fx.feeBps),
        solverFeeBps: BigInt(fx.solverFeeBps),
        block: Number(b.number),
      };
    },
    listEdges,
    getQuotes: async () => fx.pairs.map((x) => quoteForPair(x.id)),
    async previewStrip(edgeId, amount) {
      const [advance, discount, fee] = await publicClient.readContract({
        address: D.polyStripVault,
        abi: VAULT_ABI,
        functionName: 'previewStrip',
        args: [edgeId, amount],
      });
      return { advance, discount, fee, source: 'onchain' };
    },
    async getBalances(): Promise<Balances> {
      const [usdc, native, edges] = await Promise.all([
        publicClient.readContract({ address: D.usdcE, abi: ERC20_ABI, functionName: 'balanceOf', args: [trader] }),
        publicClient.getBalance({ address: trader }),
        listEdges(),
      ]);
      const pSpread: Record<string, bigint> = {};
      await Promise.all(
        edges.map(async (e) => {
          const token = await publicClient.readContract({
            address: D.polyStripVault,
            abi: VAULT_ABI,
            functionName: 'getSpreadToken',
            args: [e.id],
          });
          if (token !== '0x0000000000000000000000000000000000000000') {
            pSpread[e.id] = await publicClient.readContract({
              address: token,
              abi: ERC20_ABI,
              functionName: 'balanceOf',
              args: [trader],
            });
          }
        }),
      );
      return { usdc, native, pSpread, yesB: {}, noA: {} };
    },
    async getVault() {
      const read = (fn: 'seniorAssets' | 'juniorAssets' | 'idleUsdc' | 'totalOutstandingPar' | 'utilization') =>
        publicClient.readContract({ address: D.tranchedCreditVault, abi: CREDIT_VAULT_ABI, functionName: fn });
      const price = (address: Address) =>
        publicClient.readContract({ address, abi: ERC4626_ABI, functionName: 'convertToAssets', args: [10n ** 12n] });
      const [seniorAssets, juniorAssets, idleUsdc, totalOutstandingPar, utilizationBps, sP, jP] = await Promise.all([
        read('seniorAssets'),
        read('juniorAssets'),
        read('idleUsdc'),
        read('totalOutstandingPar'),
        read('utilization'),
        price(D.sPolyUSDC),
        price(D.jPolyUSDC),
      ]);
      return {
        seniorAssets,
        juniorAssets,
        idleUsdc,
        totalOutstandingPar,
        utilizationBps,
        seniorSharePrice: sP,
        juniorSharePrice: jP,
      };
    },
    async getAgents() {
      const events = await readLogs();
      const roles: [AgentInfo['role'], Address][] = [
        ['discovery', D.discoveryAgent],
        ['hunter', D.hunterAgent],
        ['solver', D.solverAgent],
      ];
      return Promise.all(
        roles.map(async ([role, address]) => {
          const usdc = await publicClient.readContract({
            address: D.usdcE,
            abi: ERC20_ABI,
            functionName: 'balanceOf',
            args: [address],
          });
          const proposedCount = events.filter(
            (e) => e.name === 'EdgeProposed' && e.args.proposer?.toLowerCase() === address.toLowerCase(),
          ).length;
          const rejectedCount = events.filter((e) => e.name === 'EdgeRejected').length;
          // EdgeRejected emits total bondPaid (proposer bond + challenger's own bond returned).
          // Hunter's net bounty is bondPaid - ownBond ($5, not $10).
          const bounties = events
            .filter((e) => e.name === 'EdgeRejected' && e.args.challenger?.toLowerCase() === address.toLowerCase())
            .reduce((a, e) => {
              const paid = BigInt(e.args.bondPaid ?? 0);
              return a + (paid > 5_000_000n ? paid - 5_000_000n : paid);
            }, 0n);
          const fills = events.filter(
            (e) => e.name === 'UnwindFilled' && e.args.solver?.toLowerCase() === address.toLowerCase(),
          );
          const activeBonds = Math.max(0, proposedCount - rejectedCount);
          const bondsStaked = role === 'discovery' ? BigInt(activeBonds) * 5_000_000n : 0n;
          return {
            role,
            address,
            usdc,
            bondsStaked,
            earned: bounties,
            intentsFilled: fills.length,
          };
        }),
      );
    },
    getEvents: readLogs,
    async getAudit(edgeId): Promise<AuditView> {
      const [events, edgeData] = await Promise.all([
        readLogs(),
        publicClient.readContract({
          address: D.implicationRegistry,
          abi: REGISTRY_ABI,
          functionName: 'getEdge',
          args: [edgeId],
        }),
      ]);
      const mine = events.filter((e) => e.args.edgeId?.toLowerCase() === edgeId.toLowerCase());
      const rejected = mine.find((e) => e.name === 'EdgeRejected');
      const challenged = mine.find((e) => e.name === 'EdgeChallenged');
      if (!rejected) return { edgeId, witness: witnesses[edgeId] };
      const bondPaid = BigInt(rejected.args.bondPaid ?? 10_000_000);
      const netSlash = bondPaid > 5_000_000n ? bondPaid - 5_000_000n : bondPaid;
      return {
        edgeId,
        witness: witnesses[edgeId],
        bond: {
          proposer: edgeData.proposer,
          hunter: (rejected.args.challenger ?? edgeData.challenger) as Address,
          proposerDelta: -netSlash,
          hunterDelta: netSlash,
          txs: [
            challenged && { label: 'challenge', hash: challenged.tx, block: challenged.block },
            { label: 'ruling + slash', hash: rejected.tx, block: rejected.block },
          ].filter(Boolean) as TxRef[],
        },
      };
    },
    async getLending() {
      const [loan, ltvBps, markPrice] = await Promise.all([
        publicClient.readContract({ address: D.mockLendingVault, abi: MOCK_LENDING_ABI, functionName: 'loans', args: [trader] }),
        publicClient.readContract({ address: D.mockLendingVault, abi: MOCK_LENDING_ABI, functionName: 'currentLtvBps', args: [trader] }),
        publicClient.readContract({ address: D.mockLendingVault, abi: MOCK_LENDING_ABI, functionName: 'markPriceUsdc' }),
      ]);
      const [collateralShares, , liquidated] = loan;
      const collateralValue =
        collateralShares > 0n ? (collateralShares * markPrice) / 1_000_000n : liquidated ? 0n : 100_000_000n;
      return {
        ltvBps: collateralShares > 0n ? ltvBps : liquidated ? 9_090n : 5_000n,
        isLiquidated: liquidated,
        collateralValue,
      };
    },
    async getResolution(edgeId): Promise<LegResolution> {
      const [edgeData, events] = await Promise.all([
        publicClient.readContract({ address: D.implicationRegistry, abi: REGISTRY_ABI, functionName: 'getEdge', args: [edgeId] }),
        readLogs(),
      ]);
      const [denA, denB] = await Promise.all([
        publicClient.readContract({ address: D.ctf, abi: CTF_ABI, functionName: 'payoutDenominator', args: [edgeData.conditionIdA] }),
        publicClient.readContract({ address: D.ctf, abi: CTF_ABI, functionName: 'payoutDenominator', args: [edgeData.conditionIdB] }),
      ]);
      const readPayout = async (cid: Hex, den: bigint) => {
        if (den === 0n) return undefined;
        const [p0, p1] = await Promise.all([
          publicClient.readContract({ address: D.ctf, abi: CTF_ABI, functionName: 'payoutNumerators', args: [cid, 0n] }),
          publicClient.readContract({ address: D.ctf, abi: CTF_ABI, functionName: 'payoutNumerators', args: [cid, 1n] }),
        ]);
        return [p0, p1] as const;
      };
      const [A, B] = await Promise.all([readPayout(edgeData.conditionIdA, denA), readPayout(edgeData.conditionIdB, denB)]);
      const ev = events.filter((e) => e.args.edgeId?.toLowerCase() === edgeId.toLowerCase());
      const claimed = ev.find((e) => e.name === 'SpreadClaimed');
      return {
        A,
        B,
        settled: ev.some((e) => e.name === 'Settled'),
        claimed: claimed ? BigInt(claimed.args.usdcOut ?? claimed.args.amount ?? 0) : undefined,
      };
    },
    async getHookStatus(): Promise<HookStatus> {
      const [utilizationBps, feePips, sPolyBalance] = await Promise.all([
        publicClient.readContract({ address: D.tranchedCreditVault, abi: CREDIT_VAULT_ABI, functionName: 'utilization' }),
        publicClient.readContract({ address: D.utilizationFeeHook, abi: UTILIZATION_FEE_HOOK_ABI, functionName: 'getDynamicFee' }),
        publicClient.readContract({ address: D.sPolyUSDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [trader] }),
      ]);
      return {
        utilizationBps,
        feePips: Number(feePips),
        hookAddress: D.utilizationFeeHook,
        poolManager: D.uniswapV4PoolManager,
        sPolyBalance,
      };
    },

    async strip(edgeId, amount, minOut) {
      const { wallet, account } = requireSigner();
      const edgeData = await publicClient.readContract({
        address: D.implicationRegistry,
        abi: REGISTRY_ABI,
        functionName: 'getEdge',
        args: [edgeId],
      });

      // Ensure trader has CTF shares for both legs (split USDC.e on real Polymarket CTF if needed)
      const [colA, colB] = await Promise.all([
        publicClient.readContract({ address: D.ctf, abi: CTF_ABI, functionName: 'getCollectionId', args: [zeroHash, edgeData.conditionIdA, 2n] }),
        publicClient.readContract({ address: D.ctf, abi: CTF_ABI, functionName: 'getCollectionId', args: [zeroHash, edgeData.conditionIdB, 1n] }),
      ]);
      const [posNoA, posYesB] = await Promise.all([
        publicClient.readContract({ address: D.ctf, abi: CTF_ABI, functionName: 'getPositionId', args: [D.usdcE, colA] }),
        publicClient.readContract({ address: D.ctf, abi: CTF_ABI, functionName: 'getPositionId', args: [D.usdcE, colB] }),
      ]);
      const [balNoA, balYesB, approved] = await Promise.all([
        publicClient.readContract({ address: D.ctf, abi: CTF_ABI, functionName: 'balanceOf', args: [account.address, posNoA] }),
        publicClient.readContract({ address: D.ctf, abi: CTF_ABI, functionName: 'balanceOf', args: [account.address, posYesB] }),
        publicClient.readContract({ address: D.ctf, abi: EXTRA_CTF_ABI, functionName: 'isApprovedForAll', args: [account.address, D.polyStripVault] }),
      ]);

      if (balNoA < amount || balYesB < amount) {
        const approveHash = await wallet.writeContract({
          account,
          chain: polygonFork,
          address: D.usdcE,
          abi: ERC20_ABI,
          functionName: 'approve',
          args: [D.ctf, amount * 2n],
        });
        await publicClient.waitForTransactionReceipt({ hash: approveHash });
        if (balNoA < amount) {
          const h = await wallet.writeContract({
            account,
            chain: polygonFork,
            address: D.ctf,
            abi: CTF_ABI,
            functionName: 'splitPosition',
            args: [D.usdcE, zeroHash, edgeData.conditionIdA, [1n, 2n], amount - balNoA],
          });
          await publicClient.waitForTransactionReceipt({ hash: h });
        }
        if (balYesB < amount) {
          const h = await wallet.writeContract({
            account,
            chain: polygonFork,
            address: D.ctf,
            abi: CTF_ABI,
            functionName: 'splitPosition',
            args: [D.usdcE, zeroHash, edgeData.conditionIdB, [1n, 2n], amount - balYesB],
          });
          await publicClient.waitForTransactionReceipt({ hash: h });
        }
      }
      if (!approved) {
        const h = await wallet.writeContract({
          account,
          chain: polygonFork,
          address: D.ctf,
          abi: CTF_ABI,
          functionName: 'setApprovalForAll',
          args: [D.polyStripVault, true],
        });
        await publicClient.waitForTransactionReceipt({ hash: h });
      }

      const hash = await wallet.writeContract({
        account,
        chain: polygonFork,
        address: D.polyStripVault,
        abi: VAULT_ABI,
        functionName: 'strip',
        args: [edgeId, amount, minOut],
      });
      const r = await wait(hash, 'strip');
      notify();
      return r;
    },

    async unwind(edgeId, spreadAmount, minUsdcOut) {
      const { account } = requireSigner();
      const nativeBefore = await publicClient.getBalance({ address: account.address });
      const spreadToken = await publicClient.readContract({
        address: D.polyStripVault,
        abi: VAULT_ABI,
        functionName: 'getSpreadToken',
        args: [edgeId],
      });
      const [permitNonce, tokenName] = await Promise.all([
        publicClient.readContract({ address: spreadToken, abi: ERC20_ABI, functionName: 'nonces', args: [account.address] }),
        publicClient.readContract({ address: spreadToken, abi: ERC20_ABI, functionName: 'name' }),
      ]);
      const deadline = (await now()) + 3600n;
      const intentNonce = BigInt(Date.now());

      const intent = { trader: account.address, edgeId, spreadAmount, minUsdcOut, deadline, nonce: intentNonce };
      const intentSig = await account.signTypedData({
        domain: {
          name: 'PolyStripUnwindRouter',
          version: '1',
          chainId: polygonFork.id,
          verifyingContract: D.intentUnwindRouter,
        },
        types: UNWIND_INTENT_TYPES,
        primaryType: 'UnwindIntent',
        message: intent,
      });

      const permit = { owner: account.address, spender: D.intentUnwindRouter, value: spreadAmount, nonce: permitNonce, deadline };
      const permitSig = await account.signTypedData({
        domain: {
          name: tokenName,
          version: '1',
          chainId: polygonFork.id,
          verifyingContract: spreadToken,
        },
        types: PERMIT_TYPES,
        primaryType: 'Permit',
        message: permit,
      });

      const res = await fetch('/api/demo/unwind', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ intent, intentSig, permit, permitSig }, (_, v) => (typeof v === 'bigint' ? v.toString() : v)),
      });
      const json = (await res.json()) as { txHash?: Hex; usdcOut?: string; error?: string };
      if (!res.ok || !json.txHash) throw new Error(json.error ?? 'Solver unwind failed');
      const tx = await wait(json.txHash, 'fillUnwind (sent by Solver)');
      const nativeAfter = await publicClient.getBalance({ address: account.address });
      notify();
      return { tx, usdcOut: BigInt(json.usdcOut ?? '0'), nativeBefore, nativeAfter };
    },

    async claimSpread(edgeId) {
      const { wallet, account } = requireSigner();
      const spreadToken = await publicClient.readContract({
        address: D.polyStripVault,
        abi: VAULT_ABI,
        functionName: 'getSpreadToken',
        args: [edgeId],
      });
      const bal = await publicClient.readContract({
        address: spreadToken,
        abi: ERC20_ABI,
        functionName: 'balanceOf',
        args: [account.address],
      });
      if (bal === 0n) throw new Error('No pSpread balance to claim');
      const hash = await wallet.writeContract({
        account,
        chain: polygonFork,
        address: D.polyStripVault,
        abi: VAULT_ABI,
        functionName: 'claimSpread',
        args: [edgeId, bal],
      });
      const r = await wait(hash, 'claimSpread');
      notify();
      return r;
    },

    async swapSeniorToUsdc(amountUsdc) {
      const res = await fetch('/api/demo/v4-swap', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amountUsdc: amountUsdc.toString() }),
      });
      const json = (await res.json()) as { txs?: TxRef[]; error?: string };
      if (!res.ok || !json.txs?.[0]) throw new Error(json.error ?? 'Uniswap v4 swap failed');
      notify();
      return json.txs[0];
    },

    demo: {
      carelessProposal: async () => {
        const r = await demoApi.carelessProposal();
        notify();
        return r;
      },
      hunterAudit: async (edgeId) => {
        const r = await demoApi.hunterAudit(edgeId);
        if (r.data?.witness) witnesses[edgeId] = r.data.witness as Witness;
        notify();
        return r;
      },
      cleanEdge: async (pairId) => {
        const r = await demoApi.cleanEdge(pairId);
        notify();
        return r;
      },
      resolve: async (edgeId, leg, payouts) => {
        const r = await demoApi.resolve(edgeId, leg, payouts);
        notify();
        return r;
      },
      settle: async (edgeId) => {
        const r = await demoApi.settle(edgeId);
        notify();
        return r;
      },
      crash: async (pct) => {
        const r = await demoApi.crash(pct);
        notify();
        return r;
      },
      reset: async () => {
        const r = await demoApi.reset();
        notify();
        return r;
      },
    },
    subscribe(cb) {
      subs.add(cb);
      const unwatch = publicClient.watchBlockNumber({ onBlockNumber: () => cb(), pollingInterval: 2_000 });
      return () => {
        subs.delete(cb);
        unwatch();
      };
    },
  };
  return p;
}
