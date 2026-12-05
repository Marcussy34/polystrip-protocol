import { keccak256, toBytes, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  CREDIT_VAULT_ABI,
  ERC20_ABI,
  FAST_ARBITRATOR_ABI,
  REGISTRY_ABI,
  auditImplicationPair,
  generateLlmExplanation,
  loadChainFixtures,
  loadDeployments,
  signClobQuote,
  type PairRef,
} from "@polystrip/shared";
import {
  CHAIN_ID,
  CHAIN_LABEL,
  IS_MAINNET,
  LIVE_MARKETS,
  agentKey,
  assertRpcChain,
  makePublicClient,
  makeWalletClient,
  readOnchainAncillaryData,
} from "./clients.js";
import { resolvePairQuote } from "./polymarket.js";

const DISCOVERY_PK = agentKey(
  "DISCOVERY_AGENT_KEY",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6"
);
const QUOTE_SIGNER_PK = agentKey(
  "QUOTE_SIGNER_KEY",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"
);

const EDGE_STATE = ["NONE", "PROPOSED", "CHALLENGED", "ACTIVE", "FROZEN", "CLOSED", "SETTLED", "REJECTED"];
const DEFAULT_MAX_CAP = 30_000_000n; // $30 (fork: 2x the $15 Junior seed)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function argValue(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  if (i >= 0 && args[i + 1] && !args[i + 1].startsWith("--")) return args[i + 1];
  const eq = args.find((a) => a.startsWith(`${flag}=`));
  return eq ? eq.slice(flag.length + 1) : undefined;
}

/**
 * Discovery Agent.
 *   --careless           Beat 1: propose the real DATE_MISMATCH trap pair (skips the local audit)
 *   --pair <name>        clean (default) | finalist (mainnet Dec 7 ladder) | dec5 (mainnet Dec 5 ladder, settles first) | trap
 *   --activate           after warmup, sign a ClobQuote and call activateEdge()
 *   --dry-run            audit + evidence hash only, no transactions
 *   --allow-snapshot     mainnet only: accept the build-time mainnet-quotes.json snapshot if live
 *                        Gamma/CLOB fails (default: refuse, since the signer would attest stale asks)
 *
 * Fork (31337): warps warmup with evm_increaseTime and uses fork-quotes.json.
 *   MARKET_SET=live: same fork helpers, but Dec 5/6/7 mainnet fixtures + live Polymarket asks
 *   (mainnet-quotes.json snapshot fallback) on a fork of the latest Polygon block.
 * Mainnet (137): waits for the real onchain warmupEnd, quotes live Polymarket prices
 *                (snapshot fallback only with --allow-snapshot), resumes edges that already exist.
 */
async function main() {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const careless = args.includes("--careless");
  const activate = args.includes("--activate");
  const dryRun = args.includes("--dry-run");
  const allowSnapshot = !IS_MAINNET || args.includes("--allow-snapshot");
  const pairName = careless ? "trap" : (argValue(args, "--pair") ?? "clean");

  await assertRpcChain();
  const deployments = loadDeployments();
  const fixtures = loadChainFixtures(CHAIN_ID);
  const publicClient = makePublicClient();
  const { account, wallet } = makeWalletClient(DISCOVERY_PK);

  const pairRef: PairRef | undefined =
    pairName === "trap"
      ? fixtures.questions.trapPair
      : pairName === "finalist"
        ? fixtures.questions.finalistPair
        : pairName === "dec5"
          ? fixtures.questions.dec5Pair
          : pairName === "clean"
          ? fixtures.questions.cleanPair
          : undefined;
  if (!pairRef) throw new Error(`Unknown or unavailable --pair '${pairName}' on ${CHAIN_LABEL}`);
  const isTrap = pairName === "trap";

  // Beat 1 (--careless): real DATE_MISMATCH trap. Fork: Dec 5 >$1,800 => Dec 4 >$1,600. Mainnet: Dec 7 >$1,500 => Dec 6 >$1,400.
  // Beat 2 (honest): clean same-day pair. Fork: Dec 4 1800 => 1600. Mainnet: Dec 6 1500 => 1400 (finalist: Dec 7).
  const marketA = fixtures.market(pairRef.legA);
  const marketB = fixtures.market(pairRef.legB);

  const ancA = await readOnchainAncillaryData(deployments.umaCtfAdapter, marketA.questionId);
  const ancB = await readOnchainAncillaryData(deployments.umaCtfAdapter, marketB.questionId);

  const edgeId = await publicClient.readContract({
    address: deployments.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: "computeEdgeId",
    args: [marketA.conditionId, marketB.conditionId],
  });

  let explanation: string | undefined;
  if (!isTrap) {
    const audit = auditImplicationPair(edgeId, ancA, ancB);
    if (!audit.validImplication) {
      console.log(JSON.stringify({ agent: "discovery", action: "rejected_locally", edgeId, trapClass: audit.trapClass }));
      return;
    }
    explanation = await generateLlmExplanation(
      `In 1-2 plain sentences, explain why Polymarket Market A logically implies Market B.\nMarket A: ${ancA}\nMarket B: ${ancB}`
    );
  }

  const evidencePayload = {
    schema: "polystrip.edge.v1",
    claim: "A => B",
    a: { conditionId: marketA.conditionId, questionId: marketA.questionId, adapter: deployments.umaCtfAdapter },
    b: { conditionId: marketB.conditionId, questionId: marketB.questionId, adapter: deployments.umaCtfAdapter },
    carelessMode: careless,
    ...(explanation ? { explanation } : {}),
  };
  const evidenceHash = keccak256(toBytes(JSON.stringify(evidencePayload)));

  if (dryRun) {
    console.log(
      JSON.stringify({ agent: "discovery", action: "dry_run", chain: CHAIN_LABEL, pair: pairName, edgeId, evidenceHash })
    );
    return;
  }

  let existing = await publicClient.readContract({
    address: deployments.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: "getEdge",
    args: [edgeId],
  });

  if (existing.state === 0) {
    // Approve USDC.e proposal bond ($5). Fork keeps the original $50 blanket approval;
    // mainnet approves exactly the arbitrator bond, and only if the allowance is short.
    if (IS_MAINNET) {
      const bond = await publicClient.readContract({
        address: deployments.fastChallengeArbitrator,
        abi: FAST_ARBITRATOR_ABI,
        functionName: "bondAmount",
      });
      const allowance = await publicClient.readContract({
        address: deployments.usdcE,
        abi: ERC20_ABI,
        functionName: "allowance",
        args: [account.address, deployments.implicationRegistry],
      });
      if (allowance < bond) {
        const approveHash = await wallet.writeContract({
          address: deployments.usdcE,
          abi: ERC20_ABI,
          functionName: "approve",
          args: [deployments.implicationRegistry, bond],
        });
        await publicClient.waitForTransactionReceipt({ hash: approveHash });
      }
    } else {
      const approveHash = await wallet.writeContract({
        address: deployments.usdcE,
        abi: ERC20_ABI,
        functionName: "approve",
        args: [deployments.implicationRegistry, 50_000_000n],
      });
      await publicClient.waitForTransactionReceipt({ hash: approveHash });
    }

    // Real fixture expectedEndUnix values (fork: Dec 4 = 1796403600, Dec 5 = 1796490000; mainnet: Dec 6/7 17:00 UTC)
    const expectedEndA = BigInt(marketA.expectedEndUnix);
    const expectedEndB = BigInt(marketB.expectedEndUnix);
    const disputeBuffer = 2n * 86400n;

    const proposeHash = await wallet.writeContract({
      address: deployments.implicationRegistry,
      abi: REGISTRY_ABI,
      functionName: "proposeEdge",
      args: [marketA.conditionId, marketB.conditionId, expectedEndA, expectedEndB, disputeBuffer, evidenceHash],
    });
    await publicClient.waitForTransactionReceipt({ hash: proposeHash });
    console.log(
      JSON.stringify({
        agent: "discovery",
        action: isTrap ? "propose_careless_trap" : "propose_clean",
        edgeId,
        trapClass: isTrap ? (pairRef.trapClass ?? "DATE_MISMATCH") : null,
        tx: proposeHash,
      })
    );
    existing = await publicClient.readContract({
      address: deployments.implicationRegistry,
      abi: REGISTRY_ABI,
      functionName: "getEdge",
      args: [edgeId],
    });
  } else {
    console.log(
      JSON.stringify({
        agent: "discovery",
        action: "already_proposed",
        edgeId,
        state: existing.state,
        stateName: EDGE_STATE[existing.state] ?? "UNKNOWN",
      })
    );
  }

  if (!activate || isTrap) return;

  if (existing.state !== 1) {
    console.log(
      JSON.stringify({
        agent: "discovery",
        action: "activate_skipped",
        edgeId,
        reason: `edge is ${EDGE_STATE[existing.state] ?? existing.state}, not PROPOSED`,
      })
    );
    return;
  }
  if (existing.proposer.toLowerCase() !== account.address.toLowerCase()) {
    throw new Error(`activateEdge is proposer-only: edge proposer ${existing.proposer} != ${account.address}`);
  }

  if (IS_MAINNET) {
    // Real 5-minute onchain warmup: never warp time on Polygon Mainnet.
    let lastPrint = 0;
    for (;;) {
      const blk = await publicClient.getBlock();
      if (blk.timestamp >= existing.warmupEnd) break;
      const remaining = Number(existing.warmupEnd - blk.timestamp);
      if (Date.now() - lastPrint > 15_000) {
        console.log(
          JSON.stringify({ agent: "discovery", action: "warmup_wait", edgeId, secondsRemaining: remaining, block: blk.number.toString() })
        );
        lastPrint = Date.now();
      }
      await sleep(Math.min(5_000, Math.max(1_000, remaining * 1000)));
    }
    // Warmup is the Hunter's window: re-check the edge was not challenged meanwhile.
    const fresh = await publicClient.readContract({
      address: deployments.implicationRegistry,
      abi: REGISTRY_ABI,
      functionName: "getEdge",
      args: [edgeId],
    });
    if (fresh.state !== 1) {
      console.log(
        JSON.stringify({ agent: "discovery", action: "activate_skipped", edgeId, reason: `edge became ${EDGE_STATE[fresh.state]}` })
      );
      return;
    }
  } else {
    await publicClient.request({ method: "evm_increaseTime" as any, params: [305] as any });
    await publicClient.request({ method: "evm_mine" as any, params: [] as any });
  }

  // Live-market fork: live Polymarket asks first, mainnet-quotes.json snapshot as fallback (no real funds).
  const pairQuote = await resolvePairQuote(
    fixtures,
    marketA.conditionId,
    marketB.conditionId,
    IS_MAINNET || LIVE_MARKETS,
    allowSnapshot
  );
  const minQuote = await publicClient.readContract({
    address: deployments.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: "MIN_ACTIVATION_QUOTE",
  });
  const quoteSum = BigInt(pairQuote.askYesB) + BigInt(pairQuote.askNoA);
  console.log(
    JSON.stringify({
      agent: "discovery",
      action: "quote",
      edgeId,
      origin: pairQuote.origin,
      askYesB: pairQuote.askYesB,
      askNoA: pairQuote.askNoA,
      sum: quoteSum.toString(),
      minActivationQuote: minQuote.toString(),
      ...(pairQuote.note ? { note: pairQuote.note } : {}),
    })
  );
  if (quoteSum < minQuote) {
    throw new Error(
      `askYesB + askNoA = ${quoteSum} < MIN_ACTIVATION_QUOTE ${minQuote}: activateEdge would revert PairPricedAsBroken (market prices the pair as broken).`
    );
  }

  // Single-edge loss bound: cap <= juniorAssets * maxEdgeCapBpsOfJunior / 10_000 (mainnet Junior seed is small).
  const [juniorAssets, capBps] = await Promise.all([
    publicClient.readContract({
      address: deployments.tranchedCreditVault,
      abi: CREDIT_VAULT_ABI,
      functionName: "juniorAssets",
    }),
    publicClient.readContract({
      address: deployments.implicationRegistry,
      abi: REGISTRY_ABI,
      functionName: "maxEdgeCapBpsOfJunior",
    }),
  ]);
  const maxAllowedCap = (juniorAssets * capBps) / 10_000n;
  const capEnv = process.env.MAX_CAPACITY_USDC ?? process.env.EDGE_MAX_CAP_USDC;
  const wantedCap = capEnv ? BigInt(capEnv) : DEFAULT_MAX_CAP;
  const maxCapacityUsdc = wantedCap < maxAllowedCap ? wantedCap : maxAllowedCap;
  if (maxCapacityUsdc === 0n) {
    throw new Error(`Junior tranche is empty (juniorAssets=${juniorAssets}); activateEdge would revert CapAboveJunior.`);
  }

  const latest = await publicClient.getBlock();
  const quoteAccount = privateKeyToAccount(QUOTE_SIGNER_PK);
  if (quoteAccount.address.toLowerCase() !== deployments.quoteSigner.toLowerCase()) {
    throw new Error(`QUOTE_SIGNER_KEY address ${quoteAccount.address} != deployed quoteSigner ${deployments.quoteSigner}`);
  }

  const quote = {
    edgeId,
    askYesB: BigInt(pairQuote.askYesB),
    askNoA: BigInt(pairQuote.askNoA),
    observedAt: latest.timestamp,
  };
  const sig = await signClobQuote(quoteAccount, deployments.implicationRegistry, deployments.chainId, quote);

  const actHash = await wallet.writeContract({
    address: deployments.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: "activateEdge",
    args: [edgeId, maxCapacityUsdc, quote, sig],
  });
  await publicClient.waitForTransactionReceipt({ hash: actHash });
  console.log(
    JSON.stringify({
      agent: "discovery",
      action: "activate_edge",
      edgeId,
      trapClass: null,
      maxCapacityUsdc: maxCapacityUsdc.toString(),
      quoteOrigin: pairQuote.origin,
      tx: actHash,
    })
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
