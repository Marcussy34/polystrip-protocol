/**
 * Onchain protocol: one implementation for the Anvil fork (31337) and live Polygon Mainnet (137).
 *
 *   fork    -> trader = Anvil demo key (NEXT_PUBLIC_DEMO_TRADER_KEY), demo actions via /api/demo/*.
 *   mainnet -> trader = connected wagmi wallet (strip, EIP-712 unwind + permit, claimSpread,
 *              settleEdge and the Uniswap v4 exit swap are all wallet-signed in the browser);
 *              fork-only demo actions throw; logs are scanned in chunks from deployBlock.
 */
import {
  decodeEventLog,
  hexToString,
  parseAbi,
  zeroAddress,
  zeroHash,
  type Abi,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type Log,
  type PublicClient,
  type Transport,
  type WalletClient,
} from 'viem';
import { getAccount, getWalletClient } from 'wagmi/actions';
import type { PolyStripDeployments } from '@polystrip/shared';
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
import { fx } from '../fixtures';
import { CHAIN_ID, CHAIN_LABEL, IS_MAINNET, chain, demoTrader, publicClient, traderWallet, wagmiConfig } from '../chain';
import { MAINNET_V4_MAX_USDC, MAINNET_V4_PRICE_LIMIT_BPS, V4_SWAP_ROUTER_ABI, v4ExitSwapArgs } from '../v4';
import { demoApi } from './demoClient';
import { createLogScanner } from './logs';
import { pairNames } from '../pairName';
import type {
  AgentInfo,
  AuditView,
  Balances,
  DemoResponse,
  Edge,
  EdgeState,
  HookStatus,
  LegResolution,
  LegStatus,
  Protocol,
  ProtocolEvent,
  Quote,
  SignedUnwind,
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

// `@deployments` is aliased per chain in next.config.ts (deployments.json | deployments.mainnet.json).
const D = deployments as unknown as PolyStripDeployments;
if (D.chainId !== CHAIN_ID) {
  throw new Error(`deployments chainId ${D.chainId} does not match NEXT_PUBLIC_CHAIN_ID ${CHAIN_ID}`);
}

const FROM_BLOCK = BigInt(D.deployBlock ?? D.forkBlock ?? fx.forkBlock ?? 0);
/** eth_getLogs window; Polygon RPCs commonly cap ranges at 1k-10k blocks. */
const LOG_CHUNK = Number(process.env.NEXT_PUBLIC_LOG_CHUNK_BLOCKS ?? '2000');
/** Block polling for UI refresh. Polygon makes a block every ~2s; refetching everything that often is wasteful on a public RPC. */
const POLL_MS = Number(process.env.NEXT_PUBLIC_POLL_MS ?? (IS_MAINNET ? '8000' : '2000'));

const questionByCondition = Object.fromEntries(
  Object.entries(fx.questions).map(([key, q]) => [q.conditionId.toLowerCase(), { key, questionId: q.questionId as Hex }]),
);

const logSources: { address: Address; abi: Abi }[] = [
  { address: D.implicationRegistry, abi: [...REGISTRY_ABI, ...EXTRA_REGISTRY_ABI] as Abi },
  { address: D.polyStripVault, abi: [...VAULT_ABI, ...EXTRA_VAULT_ABI] as Abi },
  { address: D.intentUnwindRouter, abi: [...UNWIND_ROUTER_ABI, ...EXTRA_ROUTER_ABI] as Abi },
];
const abiByAddress = new Map(logSources.map((s) => [s.address.toLowerCase(), s.abi]));

const scanner = createLogScanner({
  client: publicClient as PublicClient,
  addresses: logSources.map((s) => s.address),
  fromBlock: FROM_BLOCK,
  chunk: LOG_CHUNK,
  // Cache on mainnet only: on the fork, Reset demo (evm_revert) must drop reverted events.
  cache: IS_MAINNET,
});
const blockTs = new Map<number, number>();

async function readLogs(): Promise<ProtocolEvent[]> {
  const out: ProtocolEvent[] = [];
  const logs: Log[] = await scanner.scan();
  for (const log of logs) {
    const abi = abiByAddress.get(log.address.toLowerCase());
    if (!abi) continue;
    try {
      const ev = decodeEventLog({ abi, data: log.data, topics: log.topics });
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
  const missing = [...new Set(out.map((e) => e.block))].filter((b) => !(IS_MAINNET && blockTs.has(b)));
  await Promise.all(
    missing.map(async (b) => {
      blockTs.set(b, Number((await publicClient.getBlock({ blockNumber: BigInt(b) })).timestamp));
    }),
  );
  return out.map((e) => ({ ...e, ts: blockTs.get(e.block) ?? 0 })).sort((a, b) => a.block - b.block);
}

/** Waits for the receipt and throws if the transaction reverted (a mined revert is not a success). */
async function receipt(hash: Hex, label: string) {
  const r = await publicClient.waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error(`${label} reverted onchain (tx ${hash})`);
  return r;
}

async function wait(hash: Hex, label: string): Promise<TxRef> {
  const r = await receipt(hash, label);
  return { label, hash, block: Number(r.blockNumber) };
}

type Signer = { wallet: WalletClient<Transport, Chain, Account>; account: Account };

/** fork: Anvil demo key. mainnet: the connected wagmi wallet, which must be on chain 137. */
async function requireSigner(): Promise<Signer> {
  if (!IS_MAINNET) {
    if (!traderWallet || !demoTrader) throw new Error('NEXT_PUBLIC_DEMO_TRADER_KEY is not set');
    return { wallet: traderWallet as unknown as Signer['wallet'], account: demoTrader };
  }
  const acct = getAccount(wagmiConfig);
  if (!acct.isConnected || !acct.address) throw new Error(`Connect a wallet on ${CHAIN_LABEL} to sign`);
  if (acct.chainId !== CHAIN_ID) throw new Error(`Wrong network: switch your wallet to ${CHAIN_LABEL}`);
  const wallet = (await getWalletClient(wagmiConfig, { chainId: CHAIN_ID })) as Signer['wallet'];
  return { wallet, account: wallet.account };
}

/** Trader whose balances are shown: demo key on the fork, connected wallet (if any) on mainnet. */
function traderAddress(): Address | undefined {
  if (IS_MAINNET) return getAccount(wagmiConfig).address;
  return (demoTrader?.address ?? D.trader) as Address;
}

function forkOnly(what: string): never {
  throw new Error(`${what} is fork-only. On ${CHAIN_LABEL} it is disabled; Beat 3 runs on the labelled Anvil fork.`);
}

function agentsCliOnly(what: string): never {
  throw new Error(`${what} runs as a CLI agent on ${CHAIN_LABEL} (pnpm --filter @polystrip/agents ...), not from the hosted app.`);
}

export function createOnchainProtocol(): Protocol {
  const subs = new Set<() => void>();
  const notify = () => subs.forEach((f) => f());
  const witnesses: Record<string, Witness> = {};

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

  /** Mainnet: simulate first so reverts surface as readable errors before the wallet prompt. */
  async function send(
    { wallet, account }: Signer,
    req: { address: Address; abi: Abi; functionName: string; args: readonly unknown[] },
  ): Promise<Hex> {
    if (IS_MAINNET) {
      await publicClient.simulateContract({ account, ...req } as Parameters<typeof publicClient.simulateContract>[0]);
    }
    return wallet.writeContract({ account, chain, ...req } as Parameters<Signer['wallet']['writeContract']>[0]);
  }

  async function legStatus(conditionId: Hex, expectedEnd: bigint): Promise<LegStatus> {
    const q = questionByCondition[conditionId.toLowerCase()];
    const [den, adapterQ] = await Promise.all([
      publicClient.readContract({ address: D.ctf, abi: CTF_ABI, functionName: 'payoutDenominator', args: [conditionId] }),
      q
        ? publicClient
            .readContract({ address: D.umaCtfAdapter, abi: UMA_CTF_ADAPTER_ABI, functionName: 'questions', args: [q.questionId] })
            .catch(() => undefined)
        : Promise.resolve(undefined),
    ]);
    return {
      conditionId,
      questionId: q?.questionId,
      payoutDenominator: den,
      expectedEnd: expectedEnd > 0n ? Number(expectedEnd) : fx.questions[q?.key ?? '']?.expectedEndUnix,
      adapterResolved: adapterQ ? Boolean(adapterQ[5]) : undefined,
      adapterPaused: adapterQ ? Boolean(adapterQ[6]) : undefined,
    };
  }

  /** EIP-712 UnwindIntent + ERC20Permit, signed by the trader (domains use the real chain id). */
  async function signUnwind(edgeId: Hex, spreadAmount: bigint, minUsdcOut: bigint): Promise<SignedUnwind> {
    // Never sign an intent that lets a solver pay nothing.
    if (minUsdcOut <= 0n) throw new Error('Refusing to sign an unwind intent with minUsdcOut = 0');
    if (spreadAmount <= 0n) throw new Error('Unwind amount must be positive');
    const { wallet, account } = await requireSigner();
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
    const intentSig = await wallet.signTypedData({
      account,
      domain: { name: 'PolyStripUnwindRouter', version: '1', chainId: CHAIN_ID, verifyingContract: D.intentUnwindRouter },
      types: UNWIND_INTENT_TYPES,
      primaryType: 'UnwindIntent',
      message: intent,
    });
    const permit = { owner: account.address, spender: D.intentUnwindRouter, value: spreadAmount, nonce: permitNonce, deadline };
    const permitSig = await wallet.signTypedData({
      account,
      domain: { name: tokenName, version: '1', chainId: CHAIN_ID, verifyingContract: spreadToken },
      types: PERMIT_TYPES,
      primaryType: 'Permit',
      message: permit,
    });
    return {
      intent: {
        trader: account.address,
        edgeId,
        spreadAmount: spreadAmount.toString(),
        minUsdcOut: minUsdcOut.toString(),
        deadline: deadline.toString(),
        nonce: intentNonce.toString(),
      },
      intentSig,
      permit: { deadline: deadline.toString() },
      permitSig,
      chainId: CHAIN_ID,
      router: D.intentUnwindRouter,
    };
  }

  /** Fork: server route. Mainnet: fork-only (or CLI-agent-only) actions throw before any request. */
  const demoCall = async (fn: () => Promise<DemoResponse>) => {
    const r = await fn();
    notify();
    return r;
  };

  const p: Protocol = {
    mode: IS_MAINNET ? 'mainnet' : 'fork',
    get trader() {
      return traderAddress() ?? zeroAddress;
    },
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
      const trader = traderAddress();
      if (!trader) return { usdc: 0n, native: 0n, pSpread: {}, yesB: {}, noA: {} };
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
          if (token !== zeroAddress) {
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
      // MockLendingVault is a fork-only Beat 3 benchmark; it is not deployed on mainnet.
      const trader = traderAddress();
      if (IS_MAINNET || !D.mockLendingVault || !trader) return { ltvBps: 0n, isLiquidated: false, collateralValue: 0n };
      const lender = D.mockLendingVault;
      const [loan, ltvBps, markPrice] = await Promise.all([
        publicClient.readContract({ address: lender, abi: MOCK_LENDING_ABI, functionName: 'loans', args: [trader] }),
        publicClient.readContract({ address: lender, abi: MOCK_LENDING_ABI, functionName: 'currentLtvBps', args: [trader] }),
        publicClient.readContract({ address: lender, abi: MOCK_LENDING_ABI, functionName: 'markPriceUsdc' }),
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
      const [legA, legB] = await Promise.all([
        legStatus(edgeData.conditionIdA, edgeData.expectedEndA),
        legStatus(edgeData.conditionIdB, edgeData.expectedEndB),
      ]);
      const readPayout = async (cid: Hex, den: bigint) => {
        if (den === 0n) return undefined;
        const [p0, p1] = await Promise.all([
          publicClient.readContract({ address: D.ctf, abi: CTF_ABI, functionName: 'payoutNumerators', args: [cid, 0n] }),
          publicClient.readContract({ address: D.ctf, abi: CTF_ABI, functionName: 'payoutNumerators', args: [cid, 1n] }),
        ]);
        return [p0, p1] as const;
      };
      const [A, B] = await Promise.all([
        readPayout(edgeData.conditionIdA, legA.payoutDenominator),
        readPayout(edgeData.conditionIdB, legB.payoutDenominator),
      ]);
      const ev = events.filter((e) => e.args.edgeId?.toLowerCase() === edgeId.toLowerCase());
      const trader = traderAddress()?.toLowerCase();
      // Mainnet: only the connected wallet's claim counts as "your payout".
      const claimed = ev.find((e) => e.name === 'SpreadClaimed' && (!IS_MAINNET || e.args.holder?.toLowerCase() === trader));
      return {
        A,
        B,
        settled: ev.some((e) => e.name === 'Settled'),
        claimed: claimed ? BigInt(claimed.args.usdcOut ?? claimed.args.amount ?? 0) : undefined,
        legs: { A: legA, B: legB },
      };
    },
    async getHookStatus(): Promise<HookStatus> {
      const trader = traderAddress();
      const [utilizationBps, feePips, sPolyBalance] = await Promise.all([
        publicClient.readContract({ address: D.tranchedCreditVault, abi: CREDIT_VAULT_ABI, functionName: 'utilization' }),
        publicClient.readContract({ address: D.utilizationFeeHook!, abi: UTILIZATION_FEE_HOOK_ABI, functionName: 'getDynamicFee' }),
        trader
          ? publicClient.readContract({ address: D.sPolyUSDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [trader] })
          : Promise.resolve(0n),
      ]);
      return {
        utilizationBps,
        feePips: Number(feePips),
        hookAddress: D.utilizationFeeHook!,
        poolManager: D.uniswapV4PoolManager,
        sPolyBalance,
      };
    },

    async strip(edgeId, amount, minOut) {
      const signer = await requireSigner();
      const { account } = signer;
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
        const needed = (balNoA < amount ? amount - balNoA : 0n) + (balYesB < amount ? amount - balYesB : 0n);
        // Mainnet: skip the approval pop-up when the wallet already allows enough USDC.e.
        const allowance = IS_MAINNET
          ? await publicClient.readContract({ address: D.usdcE, abi: ERC20_ABI, functionName: 'allowance', args: [account.address, D.ctf] })
          : 0n;
        if (!IS_MAINNET || allowance < needed) {
          const approveHash = await send(signer, {
            address: D.usdcE,
            abi: ERC20_ABI as Abi,
            functionName: 'approve',
            args: [D.ctf, IS_MAINNET ? needed : amount * 2n],
          });
          await receipt(approveHash, 'USDC.e approval');
        }
        if (balNoA < amount) {
          const h = await send(signer, {
            address: D.ctf,
            abi: CTF_ABI as Abi,
            functionName: 'splitPosition',
            args: [D.usdcE, zeroHash, edgeData.conditionIdA, [1n, 2n], amount - balNoA],
          });
          await receipt(h, 'splitPosition (leg A)');
        }
        if (balYesB < amount) {
          const h = await send(signer, {
            address: D.ctf,
            abi: CTF_ABI as Abi,
            functionName: 'splitPosition',
            args: [D.usdcE, zeroHash, edgeData.conditionIdB, [1n, 2n], amount - balYesB],
          });
          await receipt(h, 'splitPosition (leg B)');
        }
      }
      if (!approved) {
        const h = await send(signer, {
          address: D.ctf,
          abi: CTF_ABI as Abi,
          functionName: 'setApprovalForAll',
          args: [D.polyStripVault, true],
        });
        await receipt(h, 'CTF setApprovalForAll');
      }

      const hash = await send(signer, {
        address: D.polyStripVault,
        abi: VAULT_ABI as Abi,
        functionName: 'strip',
        args: [edgeId, amount, minOut],
      });
      const r = await wait(hash, 'strip');
      notify();
      return r;
    },

    async unwind(edgeId, spreadAmount, minUsdcOut) {
      if (IS_MAINNET) {
        throw new Error(`The hosted app has no Solver key on ${CHAIN_LABEL}: use "Sign exit intent" and hand the JSON to the Solver CLI.`);
      }
      const { account } = await requireSigner();
      const nativeBefore = await publicClient.getBalance({ address: account.address });
      const signed = await signUnwind(edgeId, spreadAmount, minUsdcOut);
      const res = await fetch('/api/demo/unwind', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(signed),
      });
      const json = (await res.json()) as { txHash?: Hex; usdcOut?: string; error?: string };
      if (!res.ok || !json.txHash) throw new Error(json.error ?? 'Solver unwind failed');
      const tx = await wait(json.txHash, 'fillUnwind (sent by Solver)');
      const nativeAfter = await publicClient.getBalance({ address: account.address });
      notify();
      return { tx, usdcOut: BigInt(json.usdcOut ?? '0'), nativeBefore, nativeAfter };
    },

    signUnwind: (edgeId, spreadAmount, minUsdcOut) => signUnwind(edgeId, spreadAmount, minUsdcOut),

    async claimSpread(edgeId) {
      const signer = await requireSigner();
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
        args: [signer.account.address],
      });
      if (bal === 0n) throw new Error('No pSpread balance to claim');
      const hash = await send(signer, {
        address: D.polyStripVault,
        abi: VAULT_ABI as Abi,
        functionName: 'claimSpread',
        args: [edgeId, bal],
      });
      const r = await wait(hash, 'claimSpread');
      notify();
      return r;
    },

    async swapSeniorToUsdc(amountUsdc) {
      if (!IS_MAINNET) {
        const res = await fetch('/api/demo/v4-swap', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ amountUsdc: amountUsdc.toString() }),
        });
        const json = (await res.json()) as { txs?: TxRef[]; error?: string };
        if (!res.ok || !json.txs?.[0]) throw new Error(json.error ?? 'Uniswap v4 swap failed');
        notify();
        return json.txs[0];
      }
      // Mainnet: the trader's own sPolyUSDC, signed by the connected wallet (never a server key).
      if (!D.v4SwapRouter || !D.utilizationFeeHook) throw new Error('v4SwapRouter / utilizationFeeHook missing from deployments.mainnet.json');
      const signer = await requireSigner();
      const owner = signer.account.address;
      if (amountUsdc <= 0n) throw new Error('Swap amount must be greater than 0');
      if (amountUsdc > MAINNET_V4_MAX_USDC) throw new Error('On Polygon Mainnet the v4 exit is capped at 1 sPolyUSDC per swap');
      // Price limit 1% from par: a thin or skewed pool partially fills instead of dumping at any price.
      const { shares, args } = v4ExitSwapArgs(D.sPolyUSDC, D.usdcE, D.utilizationFeeHook, amountUsdc, MAINNET_V4_PRICE_LIMIT_BPS);
      const [bal, allowance] = await Promise.all([
        publicClient.readContract({ address: D.sPolyUSDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [owner] }),
        publicClient.readContract({ address: D.sPolyUSDC, abi: ERC20_ABI, functionName: 'allowance', args: [owner, D.v4SwapRouter] }),
      ]);
      if (bal < shares) throw new Error('Not enough sPolyUSDC in the connected wallet for this swap');
      if (allowance < shares) {
        const approveHash = await send(signer, {
          address: D.sPolyUSDC,
          abi: ERC20_ABI as Abi,
          functionName: 'approve',
          args: [D.v4SwapRouter, shares],
        });
        await receipt(approveHash, 'sPolyUSDC approval');
      }
      const hash = await send(signer, {
        address: D.v4SwapRouter,
        abi: V4_SWAP_ROUTER_ABI as Abi,
        functionName: 'swap',
        args,
      });
      const r = await wait(hash, 'v4 swap (sPolyUSDC → USDC.e)');
      notify();
      return r;
    },

    demo: {
      carelessProposal: () => (IS_MAINNET ? agentsCliOnly('Careless proposal (Discovery agent)') : demoCall(demoApi.carelessProposal)),
      hunterAudit: async (edgeId) => {
        if (IS_MAINNET) agentsCliOnly('Hunter audit');
        const r = await demoApi.hunterAudit(edgeId);
        if (r.data?.witness) witnesses[edgeId] = r.data.witness as Witness;
        notify();
        return r;
      },
      cleanEdge: (pairId) => (IS_MAINNET ? agentsCliOnly('Clean edge proposal + activation') : demoCall(() => demoApi.cleanEdge(pairId))),
      resolve: (edgeId, leg, payouts) =>
        IS_MAINNET ? forkOnly('Forced reportPayouts') : demoCall(() => demoApi.resolve(edgeId, leg, payouts)),
      settle: async (edgeId) => {
        if (!IS_MAINNET) return demoCall(() => demoApi.settle(edgeId));
        // settleEdge is permissionless: the connected wallet sends it once UMA has resolved both legs.
        const hash = await send(await requireSigner(), {
          address: D.polyStripVault,
          abi: VAULT_ABI as Abi,
          functionName: 'settleEdge',
          args: [edgeId],
        });
        const tx = await wait(hash, 'settleEdge');
        notify();
        return { mode: 'mainnet', txs: [tx] };
      },
      crash: (pct) => (IS_MAINNET ? forkOnly('Flash crash') : demoCall(() => demoApi.crash(pct))),
      reset: () => (IS_MAINNET ? forkOnly('Reset demo') : demoCall(demoApi.reset)),
    },
    subscribe(cb) {
      subs.add(cb);
      const unwatch = publicClient.watchBlockNumber({ onBlockNumber: () => cb(), pollingInterval: POLL_MS });
      return () => {
        subs.delete(cb);
        unwatch();
      };
    },
  };
  return p;
}

/** @deprecated kept for older imports; the same implementation serves fork and mainnet. */
export const createForkProtocol = createOnchainProtocol;
