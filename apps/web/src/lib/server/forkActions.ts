import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  hexToString,
  http,
  keccak256,
  parseAbi,
  stringToHex,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';
import {
  CTF_ABI,
  ERC20_ABI,
  FAST_ARBITRATOR_ABI,
  REGISTRY_ABI,
  UMA_CTF_ADAPTER_ABI,
  UNWIND_ROUTER_ABI,
  VAULT_ABI,
  auditImplicationPair,
  signClobQuote,
  signFastChallengeRuling,
  type PolyStripDeployments,
} from '@polystrip/shared';
import { fx } from '@/lib/fixtures';
import { IS_LIVE_MARKETS } from '@/lib/marketSet';
import { rpc } from './demo';
import { V4_SWAP_ROUTER_ABI, v4ExitSwapArgs } from '@/lib/v4';
import type { DemoResponse, TxRef } from '@/lib/protocol/types';

const RPC_URL = process.env.RPC_URL ?? process.env.FORK_RPC_URL ?? 'http://127.0.0.1:8545';
const REPO_ROOT = path.resolve(process.cwd(), process.env.REPO_ROOT ?? '../..');

const DEPLOYER_PK = (process.env.DEPLOYER_KEY ??
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80') as Hex;
const QUOTE_SIGNER_PK = (process.env.QUOTE_SIGNER_KEY ??
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d') as Hex;
const RULING_SIGNER_PK = (process.env.RULING_SIGNER_KEY ??
  '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a') as Hex;
const DISCOVERY_PK = (process.env.DISCOVERY_AGENT_KEY ??
  '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6') as Hex;
const HUNTER_PK = (process.env.HUNTER_AGENT_KEY ??
  '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a') as Hex;
const SOLVER_PK = (process.env.SOLVER_AGENT_KEY ??
  '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba') as Hex;
const TRADER_PK = (process.env.TRADER_KEY ??
  '0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e') as Hex;

const forkChain = { ...polygon, id: 31337, name: 'Polygon Fork (Local)' };

/**
 * Every action in this file is Anvil-fork-only: it signs with Anvil default keys (fallbacks above) and/or
 * uses anvil_* / evm_* RPCs. On chain 137 the hosted app holds no private keys, so each export refuses to
 * run (the /api/demo/* routes already return 403 before reaching here; this is defense in depth).
 */
function assertFork(action: string) {
  if (process.env.NEXT_PUBLIC_CHAIN_ID === '137') {
    throw new Error(`${action} is disabled on Polygon Mainnet (137): the hosted app holds no keys; run the agents CLI instead.`);
  }
}

const MOCK_LENDING_ABI = parseAbi([
  'function markPriceUsdc() view returns (uint256)',
  'function currentLtvBps(address borrower) view returns (uint256)',
  'function loans(address borrower) view returns (uint256 collateralShares, uint256 debtUsdc, bool liquidated)',
  'function openLoan(uint256 shares, uint256 debtUsdc)',
  'function setMockPrice(uint256 newPriceUsdc)',
  'function liquidate(address borrower)',
]);

/**
 * Pinned fork: deployments.json. Live-market local fork (NEXT_PUBLIC_MARKET_SET=live): deployments.live-fork.json,
 * re-read per request so a fresh ./scripts/deploy-live-fork.sh is picked up without restarting the server.
 */
export function loadLiveDeployments(): PolyStripDeployments {
  const file = path.join(REPO_ROOT, 'packages/shared/src', IS_LIVE_MARKETS ? 'deployments.live-fork.json' : 'deployments.json');
  const d = JSON.parse(fs.readFileSync(file, 'utf8')) as PolyStripDeployments;
  if (IS_LIVE_MARKETS && d.chainId === 137) throw new Error(`${file} has chainId 137; the live-market demo runs on the local fork only.`);
  return d;
}

/** Live-market fork: real UMA expected-end times from mainnet-questions.json + the agents' 2-day dispute buffer. */
const LIVE_DISPUTE_BUFFER = 172_800n;
function expectedEnd(key: string): bigint {
  const t = fx.questions[key]?.expectedEndUnix;
  if (!t) throw new Error(`expectedEndUnix missing for market ${key}`);
  return BigInt(t);
}
function isoEt(unix: number | undefined): string {
  if (!unix) return '';
  // Polymarket daily ETH markets resolve at 12:00 ET (17:00 UTC in December).
  return new Date((unix - 5 * 3600) * 1000).toISOString().replace('.000Z', '-05:00');
}

function makeClients(pk?: Hex) {
  const transport = http(RPC_URL, { timeout: 60_000, retryCount: 3 });
  const publicClient = createPublicClient({ chain: forkChain, transport });
  const account = pk ? privateKeyToAccount(pk) : undefined;
  const wallet = account ? createWalletClient({ account, chain: forkChain, transport }) : undefined;
  return { publicClient, wallet, account };
}

async function waitTx(publicClient: ReturnType<typeof makeClients>['publicClient'], hash: Hex, label: string): Promise<TxRef> {
  const r = await publicClient.waitForTransactionReceipt({ hash });
  return { label, hash, block: Number(r.blockNumber) };
}

export async function runCarelessProposal(): Promise<DemoResponse> {
  assertFork('careless proposal');
  const D = loadLiveDeployments();
  const { publicClient, wallet, account } = makeClients(DISCOVERY_PK);
  // Pinned: Dec 5 $1,800 => Dec 4 $1,600. Live: Dec 7 $1,500 => Dec 6 $1,400 (mainnet-questions.json trapPair).
  const qA = IS_LIVE_MARKETS ? fx.questions[fx.careless.legA] : fx.questions['eth-dec5-1800-trap'];
  const qB = IS_LIVE_MARKETS ? fx.questions[fx.careless.legB] : fx.questions['eth-dec4-1600'];
  if (!qA || !qB) throw new Error('Careless pair legs missing from fixtures');
  const ends: [bigint, bigint, bigint] = IS_LIVE_MARKETS
    ? [expectedEnd(fx.careless.legA), expectedEnd(fx.careless.legB), LIVE_DISPUTE_BUFFER]
    : [1796490000n, 1796403600n, 7200n];

  const approveHash = await wallet!.writeContract({
    account: account!,
    chain: forkChain,
    address: D.usdcE,
    abi: ERC20_ABI,
    functionName: 'approve',
    args: [D.implicationRegistry, 5_000_000n],
  });
  await publicClient.waitForTransactionReceipt({ hash: approveHash });

  const evidenceHash = keccak256(stringToHex(`polystrip:careless:${Date.now()}`));
  const proposeHash = await wallet!.writeContract({
    account: account!,
    chain: forkChain,
    address: D.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: 'proposeEdge',
    args: [qA.conditionId as Hex, qB.conditionId as Hex, ...ends, evidenceHash],
  });
  const tx = await waitTx(publicClient, proposeHash, 'proposeEdge (date trap)');
  const edgeId = await publicClient.readContract({
    address: D.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: 'computeEdgeId',
    args: [qA.conditionId as Hex, qB.conditionId as Hex],
  });
  return { mode: 'fork', txs: [tx], data: { edgeId } };
}

export async function runHunterAudit(edgeId: Hex): Promise<DemoResponse> {
  assertFork('hunter audit');
  const D = loadLiveDeployments();
  const { publicClient, wallet, account } = makeClients(HUNTER_PK);
  const edge = await publicClient.readContract({
    address: D.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: 'getEdge',
    args: [edgeId],
  });

  const qByCond = Object.fromEntries(
    Object.values(fx.questions).map((q) => [q.conditionId.toLowerCase(), q.questionId as Hex]),
  );
  const questionByCond = Object.fromEntries(Object.values(fx.questions).map((q) => [q.conditionId.toLowerCase(), q]));
  const qIdA = qByCond[edge.conditionIdA.toLowerCase()];
  const qIdB = qByCond[edge.conditionIdB.toLowerCase()];
  if (!qIdA || !qIdB) throw new Error('Question IDs not found for edge legs');

  const [rawA, rawB] = await Promise.all([
    publicClient.readContract({ address: D.umaCtfAdapter, abi: UMA_CTF_ADAPTER_ABI, functionName: 'questions', args: [qIdA] }),
    publicClient.readContract({ address: D.umaCtfAdapter, abi: UMA_CTF_ADAPTER_ABI, functionName: 'questions', args: [qIdB] }),
  ]);
  const textA = hexToString(rawA[11] as Hex);
  const textB = hexToString(rawB[11] as Hex);

  const audit = auditImplicationPair(edgeId, textA, textB);
  if (audit.validImplication) {
    return { mode: 'fork', txs: [], data: { valid: true } };
  }

  const witnessHash = audit.witnessHash ?? keccak256(stringToHex(JSON.stringify(audit.witness ?? audit)));
  const approveHash = await wallet!.writeContract({
    account: account!,
    chain: forkChain,
    address: D.usdcE,
    abi: ERC20_ABI,
    functionName: 'approve',
    args: [D.implicationRegistry, 5_000_000n],
  });
  await publicClient.waitForTransactionReceipt({ hash: approveHash });

  const challengeHash = await wallet!.writeContract({
    account: account!,
    chain: forkChain,
    address: D.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: 'challengeEdge',
    args: [edgeId, witnessHash],
  });
  const tx1 = await waitTx(publicClient, challengeHash, 'challengeEdge');

  const updated = await publicClient.readContract({
    address: D.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: 'getEdge',
    args: [edgeId],
  });
  const rulingAccount = privateKeyToAccount(RULING_SIGNER_PK);
  const rulingSig = await signFastChallengeRuling(
    rulingAccount,
    D.fastChallengeArbitrator,
    D.chainId,
    updated.arbitrationId,
    true,
    witnessHash,
  );

  const rulingHash = await wallet!.writeContract({
    account: account!,
    chain: forkChain,
    address: D.fastChallengeArbitrator,
    abi: FAST_ARBITRATOR_ABI,
    functionName: 'submitRuling',
    args: [updated.arbitrationId, true, rulingSig],
  });
  const tx2 = await waitTx(publicClient, rulingHash, 'submitRuling (demo_arbiter)');

  const resolveHash = await wallet!.writeContract({
    account: account!,
    chain: forkChain,
    address: D.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: 'resolveChallenge',
    args: [edgeId],
  });
  const tx3 = await waitTx(publicClient, resolveHash, 'resolveChallenge (slash $5)');

  const witness = {
    schema: 'polystrip.witness.v1' as const,
    edgeId,
    trapClass: 'DATE_MISMATCH' as const,
    legs: IS_LIVE_MARKETS
      ? {
          A: { questionId: qIdA, resolvesAt: isoEt(questionByCond[edge.conditionIdA.toLowerCase()]?.expectedEndUnix) },
          B: { questionId: qIdB, resolvesAt: isoEt(questionByCond[edge.conditionIdB.toLowerCase()]?.expectedEndUnix) },
        }
      : {
          A: { questionId: qIdA, resolvesAt: '2026-12-05T12:00:00-05:00' },
          B: { questionId: qIdB, resolvesAt: '2026-12-04T12:00:00-05:00' },
        },
    counterexample: {
      world:
        audit.reason ??
        (IS_LIVE_MARKETS
          ? 'ETH closes $1,350 on Dec 6 (B=NO), then rallies to $1,550 on Dec 7 (A=YES).'
          : 'ETH closes $1,550 on Dec 4 (B=NO), then rallies to $1,850 on Dec 5 (A=YES).'),
      A: 'YES' as const,
      B: 'NO' as const,
      implicationHolds: false,
    },
    witnessHash,
  };

  return { mode: 'fork', txs: [tx1, tx2, tx3], data: { witness, audit } };
}

export async function runCleanEdge(pairId?: string): Promise<DemoResponse> {
  assertFork('clean edge');
  const D = loadLiveDeployments();
  const { publicClient, wallet, account } = makeClients(DISCOVERY_PK);
  const pair = fx.pairs.find((p) => p.id === pairId) ?? fx.pairs[0];
  const qA = fx.questions[pair.legA];
  const qB = fx.questions[pair.legB];
  if (!qA || !qB) throw new Error(`Unknown pair ${pair.id}`);

  const edgeId = await publicClient.readContract({
    address: D.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: 'computeEdgeId',
    args: [qA.conditionId as Hex, qB.conditionId as Hex],
  });
  const existing = await publicClient.readContract({
    address: D.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: 'getEdge',
    args: [edgeId],
  });

  if (existing.state === 3) {
    return { mode: 'fork', txs: [], data: { edgeId, alreadyActive: true } };
  }

  const txs: TxRef[] = [];
  if (existing.state === 0) {
    const approveHash = await wallet!.writeContract({
      account: account!,
      chain: forkChain,
      address: D.usdcE,
      abi: ERC20_ABI,
      functionName: 'approve',
      args: [D.implicationRegistry, 5_000_000n],
    });
    await publicClient.waitForTransactionReceipt({ hash: approveHash });

    const evidenceHash = keccak256(stringToHex(`polystrip:clean:${pair.id}:${Date.now()}`));
    const proposeHash = await wallet!.writeContract({
      account: account!,
      chain: forkChain,
      address: D.implicationRegistry,
      abi: REGISTRY_ABI,
      functionName: 'proposeEdge',
      args: [
        qA.conditionId as Hex,
        qB.conditionId as Hex,
        ...((IS_LIVE_MARKETS
          ? [expectedEnd(pair.legA), expectedEnd(pair.legB), LIVE_DISPUTE_BUFFER]
          : [1796403600n, 1796403600n, 7200n]) as [bigint, bigint, bigint]),
        evidenceHash,
      ],
    });
    txs.push(await waitTx(publicClient, proposeHash, 'proposeEdge (clean)'));
  }

  // Warp past warmup on Anvil
  await rpc('evm_increaseTime', [fx.warmupSeconds + 5]);
  await rpc('evm_mine');

  const block = await publicClient.getBlock();
  const quote = {
    edgeId,
    askYesB: BigInt(pair.askYesB),
    askNoA: BigInt(pair.askNoA),
    observedAt: block.timestamp,
  };
  const quoteAccount = privateKeyToAccount(QUOTE_SIGNER_PK);
  const sig = await signClobQuote(quoteAccount, D.implicationRegistry, D.chainId, quote);

  const activateHash = await wallet!.writeContract({
    account: account!,
    chain: forkChain,
    address: D.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: 'activateEdge',
    args: [edgeId, 30_000_000n, quote, sig],
  });
  txs.push(await waitTx(publicClient, activateHash, 'activateEdge'));
  return { mode: 'fork', txs, data: { edgeId } };
}

export async function runSolverUnwind(payload: {
  intent: { trader: Address; edgeId: Hex; spreadAmount: string; minUsdcOut: string; deadline: string; nonce: string };
  intentSig: Hex;
  permit: { deadline: string };
  permitSig: Hex;
}) {
  assertFork('solver unwind');
  const D = loadLiveDeployments();
  const { publicClient, wallet, account } = makeClients(SOLVER_PK);

  const spreadAmount = BigInt(payload.intent.spreadAmount);
  const minUsdcOut = BigInt(payload.intent.minUsdcOut);
  const usdcToTrader = minUsdcOut > 0n ? minUsdcOut : (spreadAmount * 140_000n) / 1_000_000n;

  // Split 65-byte compact permit signature into { deadline, v, r, s }
  const sigHex = payload.permitSig.slice(2);
  const r = `0x${sigHex.slice(0, 64)}` as Hex;
  const s = `0x${sigHex.slice(64, 128)}` as Hex;
  let v = parseInt(sigHex.slice(128, 130), 16);
  if (v < 27) v += 27;

  const totalNeeded = spreadAmount + usdcToTrader;
  const approveHash = await wallet!.writeContract({
    account: account!,
    chain: forkChain,
    address: D.usdcE,
    abi: ERC20_ABI,
    functionName: 'approve',
    args: [D.intentUnwindRouter, totalNeeded],
  });
  await publicClient.waitForTransactionReceipt({ hash: approveHash });

  const txHash = await wallet!.writeContract({
    account: account!,
    chain: forkChain,
    address: D.intentUnwindRouter,
    abi: UNWIND_ROUTER_ABI,
    functionName: 'fillUnwind',
    args: [
      {
        trader: payload.intent.trader,
        edgeId: payload.intent.edgeId,
        spreadAmount,
        minUsdcOut,
        deadline: BigInt(payload.intent.deadline),
        nonce: BigInt(payload.intent.nonce),
      },
      payload.intentSig,
      { deadline: BigInt(payload.permit.deadline), v, r, s },
      usdcToTrader,
    ],
  });
  await publicClient.waitForTransactionReceipt({ hash: txHash });
  return { txHash, usdcOut: usdcToTrader.toString() };
}

export async function runForkResolve(edgeId: Hex, leg: 'A' | 'B', payouts: [number, number]): Promise<DemoResponse> {
  assertFork('fork resolve');
  const D = loadLiveDeployments();
  const { publicClient } = makeClients();
  const edge = await publicClient.readContract({
    address: D.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: 'getEdge',
    args: [edgeId],
  });
  const cid = leg === 'A' ? edge.conditionIdA : edge.conditionIdB;
  const qByCond = Object.fromEntries(
    Object.values(fx.questions).map((q) => [q.conditionId.toLowerCase(), q.questionId as Hex]),
  );
  const questionId = qByCond[cid.toLowerCase()];
  if (!questionId) throw new Error(`questionId not found for conditionId ${cid}`);

  await rpc('anvil_setBalance', [D.umaCtfAdapter, '0x56bc75e2d63100000']);
  await rpc('anvil_impersonateAccount', [D.umaCtfAdapter]);
  const data = encodeFunctionData({
    abi: CTF_ABI,
    functionName: 'reportPayouts',
    args: [questionId, [BigInt(payouts[0]), BigInt(payouts[1])]],
  });
  const hash = await rpc<Hex>('eth_sendTransaction', [{ from: D.umaCtfAdapter, to: D.ctf, data }]);
  const tx = await waitTx(publicClient, hash, `reportPayouts ${leg} [${payouts.join(',')}]`);
  await rpc('anvil_stopImpersonatingAccount', [D.umaCtfAdapter]);
  return { mode: 'fork', txs: [tx] };
}

export async function runKeeperSettle(edgeId: Hex): Promise<DemoResponse> {
  assertFork('keeper settle');
  const D = loadLiveDeployments();
  const { publicClient, wallet, account } = makeClients(DEPLOYER_PK);
  const hash = await wallet!.writeContract({
    account: account!,
    chain: forkChain,
    address: D.polyStripVault,
    abi: VAULT_ABI,
    functionName: 'settleEdge',
    args: [edgeId],
  });
  const tx = await waitTx(publicClient, hash, 'settleEdge');
  return { mode: 'fork', txs: [tx] };
}

export async function runFlashCrash(pct: number): Promise<DemoResponse> {
  assertFork('flash crash');
  const D = loadLiveDeployments();
  const lender = D.mockLendingVault;
  if (!lender) throw new Error('mockLendingVault missing from deployments.json — re-run ./scripts/deploy-fork.sh');
  const { publicClient, wallet: traderWallet, account: traderAccount } = makeClients(TRADER_PK);
  const { wallet: deployerWallet, account: deployerAccount } = makeClients(DEPLOYER_PK);
  const txs: TxRef[] = [];

  const loan = await publicClient.readContract({
    address: lender,
    abi: MOCK_LENDING_ABI,
    functionName: 'loans',
    args: [traderAccount!.address],
  });
  if (loan[0] === 0n && !loan[2]) {
    // Open 2x loan ($100.0000003 collateral at $1.15 mark, $50 debt = 50% LTV)
    const openHash = await traderWallet!.writeContract({
      account: traderAccount!,
      chain: forkChain,
      address: lender,
      abi: MOCK_LENDING_ABI,
      functionName: 'openLoan',
      args: [86_956_522n, 50_000_000n],
    });
    txs.push(await waitTx(publicClient, openHash, 'openLoan (2x)'));
  }

  const basePrice = 1_150_000n;
  const crashedPrice = (basePrice * BigInt(Math.max(1, Math.round(100 - pct)))) / 100n;
  const priceHash = await deployerWallet!.writeContract({
    account: deployerAccount!,
    chain: forkChain,
    address: lender,
    abi: MOCK_LENDING_ABI,
    functionName: 'setMockPrice',
    args: [crashedPrice],
  });
  txs.push(await waitTx(publicClient, priceHash, `setMockPrice (-${pct}%)`));

  const ltv = await publicClient.readContract({
    address: lender,
    abi: MOCK_LENDING_ABI,
    functionName: 'currentLtvBps',
    args: [traderAccount!.address],
  });
  if (ltv >= 7_700n) {
    const liqHash = await deployerWallet!.writeContract({
      account: deployerAccount!,
      chain: forkChain,
      address: lender,
      abi: MOCK_LENDING_ABI,
      functionName: 'liquidate',
      args: [traderAccount!.address],
    });
    txs.push(await waitTx(publicClient, liqHash, 'liquidate (LTV ≥ 77%)'));
  }
  return { mode: 'fork', txs, data: { ltvBps: ltv.toString() } };
}

export async function runV4Swap(amountUsdc: bigint): Promise<DemoResponse> {
  assertFork('v4 swap');
  const D = loadLiveDeployments();
  if (!D.v4SwapRouter || !D.utilizationFeeHook) {
    throw new Error('Uniswap v4 hook/router not in deployments.json — re-run ./scripts/deploy-fork.sh');
  }
  const { publicClient, wallet, account } = makeClients(DEPLOYER_PK);
  const { shares, args } = v4ExitSwapArgs(D.sPolyUSDC, D.usdcE, D.utilizationFeeHook, amountUsdc);

  const approveHash = await wallet!.writeContract({
    account: account!,
    chain: forkChain,
    address: D.sPolyUSDC,
    abi: ERC20_ABI,
    functionName: 'approve',
    args: [D.v4SwapRouter, shares],
  });
  await publicClient.waitForTransactionReceipt({ hash: approveHash });

  const swapHash = await wallet!.writeContract({
    account: account!,
    chain: forkChain,
    address: D.v4SwapRouter,
    abi: V4_SWAP_ROUTER_ABI,
    functionName: 'swap',
    args,
  });
  const tx = await waitTx(publicClient, swapHash, 'v4 swap (sPolyUSDC → USDC.e)');
  return { mode: 'fork', txs: [tx] };
}
