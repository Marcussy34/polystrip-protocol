import { keccak256, toBytes, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  ERC20_ABI,
  FAST_ARBITRATOR_ABI,
  REGISTRY_ABI,
  auditImplicationPair,
  generateLlmExplanation,
  loadChainFixtures,
  loadDeployments,
  signFastChallengeRuling,
  type QuestionFixtures,
} from "@polystrip/shared";
import {
  CHAIN_ID,
  IS_MAINNET,
  agentKey,
  assertRpcChain,
  makePublicClient,
  makeWalletClient,
  readOnchainAncillaryData,
  readOnchainClarifications,
} from "./clients.js";

const HUNTER_PK = agentKey("HUNTER_AGENT_KEY", "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a");
// FastChallengeArbitrator ruling signer: on mainnet a separate key that must come from env (RULING_SIGNER_KEY).
const RULING_SIGNER_PK = agentKey(
  "RULING_SIGNER_KEY",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a"
);

const seen = new Set<string>();

async function scanOnce(dryRun: boolean, qData: QuestionFixtures) {
  const deployments = loadDeployments();
  const publicClient = makePublicClient();
  const { account: hunterAccount, wallet } = makeWalletClient(HUNTER_PK);
  const hunterAddress = hunterAccount.address;
  const qByCond = new Map(qData.markets.map((m) => [m.conditionId.toLowerCase(), m]));

  const count = await publicClient.readContract({
    address: deployments.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: "getEdgeCount",
  });

  for (let i = 0n; i < count; i++) {
    const edgeId = await publicClient.readContract({
      address: deployments.implicationRegistry,
      abi: REGISTRY_ABI,
      functionName: "edgeIds",
      args: [i],
    });
    if (seen.has(edgeId.toLowerCase())) continue;

    const edge = await publicClient.readContract({
      address: deployments.implicationRegistry,
      abi: REGISTRY_ABI,
      functionName: "getEdge",
      args: [edgeId],
    });

    // Resume: an edge this hunter challenged whose ruling/resolve did not complete (e.g. mainnet tx failure).
    if ((edge.state === 2 || edge.state === 4) && edge.challenger.toLowerCase() === hunterAddress.toLowerCase()) {
      seen.add(edgeId.toLowerCase());
      if (dryRun) continue;
      console.log(JSON.stringify({ agent: "hunter", action: "resume_challenge", edgeId, state: edge.state }));
      try {
        await ruleAndResolve(edgeId, true, null);
      } catch (e) {
        seen.delete(edgeId.toLowerCase()); // retry on the next --watch scan
        throw e;
      }
      continue;
    }

    // Only audit PROPOSED (state == 1) edges inside warmup
    if (edge.state !== 1) continue;
    seen.add(edgeId.toLowerCase());

    const mA = qByCond.get(edge.conditionIdA.toLowerCase());
    const mB = qByCond.get(edge.conditionIdB.toLowerCase());
    if (!mA || !mB) continue;

    const ancA = await readOnchainAncillaryData(deployments.umaCtfAdapter, mA.questionId);
    const ancB = await readOnchainAncillaryData(deployments.umaCtfAdapter, mB.questionId);

    // Check onchain bulletin-board clarifications posted after proposal (warmupEnd - 300s)
    const proposedAt = edge.warmupEnd > 300n ? edge.warmupEnd - 300n : 0n;
    const [updA, updB] = await Promise.all([
      readOnchainClarifications(deployments.umaCtfAdapter, mA.questionId, qData.creator),
      readOnchainClarifications(deployments.umaCtfAdapter, mB.questionId, qData.creator),
    ]);
    const clarificationChanged =
      updA.some((u) => u.timestamp >= proposedAt) || updB.some((u) => u.timestamp >= proposedAt);

    const audit = auditImplicationPair(edgeId, ancA, ancB, { clarificationChanged });

    if (audit.validImplication) {
      console.log(JSON.stringify({ agent: "hunter", action: "audit_pass", edgeId, trapClass: null, tx: null }));
      continue;
    }

    // Optional LLM confirmation/explanation (deterministic audit stays authoritative)
    let witnessHash = audit.witnessHash;
    if (audit.witness) {
      const llmNote = await generateLlmExplanation(
        `Confirm in one sentence why this Polymarket pair fails (${audit.trapClass}): ${audit.reason}`
      );
      if (llmNote) {
        audit.witness.explanation = llmNote;
        witnessHash = keccak256(toBytes(JSON.stringify(audit.witness)));
      }
    }

    if (dryRun || !witnessHash) {
      console.log(
        JSON.stringify({ agent: "hunter", action: "trap_detected_dry_run", edgeId, trapClass: audit.trapClass, tx: null })
      );
      continue;
    }

    // On any tx failure, un-mark the edge so the next --watch scan retries it
    // (re-audit if still PROPOSED, or the resume branch above if it is now CHALLENGED/RULED).
    try {
      // 1. Hunter approves $5 challenge bond and submits challengeEdge
      //    (fork: original $50 blanket approval; mainnet: exact arbitrator bond)
      const approveAmount = IS_MAINNET
        ? await publicClient.readContract({
            address: deployments.fastChallengeArbitrator,
            abi: FAST_ARBITRATOR_ABI,
            functionName: "bondAmount",
          })
        : 50_000_000n;
      const appTx = await wallet.writeContract({
        address: deployments.usdcE,
        abi: ERC20_ABI,
        functionName: "approve",
        args: [deployments.implicationRegistry, approveAmount],
      });
      await publicClient.waitForTransactionReceipt({ hash: appTx });

      const chalTx = await wallet.writeContract({
        address: deployments.implicationRegistry,
        abi: REGISTRY_ABI,
        functionName: "challengeEdge",
        args: [edgeId, witnessHash],
      });
      await publicClient.waitForTransactionReceipt({ hash: chalTx });
      console.log(
        JSON.stringify({ agent: "hunter", action: "challenge_edge", edgeId, trapClass: audit.trapClass, tx: chalTx })
      );

      // 2 + 3. Independent DemoArbiter (rulingSigner) rules for the challenger; settle and collect the slash.
      await ruleAndResolve(edgeId, true, audit.trapClass ?? null);
    } catch (e) {
      seen.delete(edgeId.toLowerCase());
      throw e;
    }
  }
}

/**
 * Usage:
 *   hunter [-- --dry-run] [--watch]            audit PROPOSED edges, challenge traps, rule + slash
 *   hunter -- --rule <edgeId> <true|false>     manual ruling by RULING_SIGNER_KEY (false = reject a griefing challenger)
 *
 * Signs a FastChallengeRuling with RULING_SIGNER_KEY over the arbitration's stored witnessHash,
 * submits it (gas paid by the hunter wallet; the signature is what authorizes), then resolveChallenge().
 * challengerWon=false lets the ruling signer reject a griefing challenge.
 */
async function ruleAndResolve(edgeId: Hex, challengerWon: boolean, trapClass: string | null) {
  const deployments = loadDeployments();
  const publicClient = makePublicClient();
  const { wallet } = makeWalletClient(HUNTER_PK);
  const rulingAccount = privateKeyToAccount(RULING_SIGNER_PK);
  if (rulingAccount.address.toLowerCase() !== deployments.rulingSigner.toLowerCase()) {
    throw new Error(`RULING_SIGNER_KEY address ${rulingAccount.address} != deployed rulingSigner ${deployments.rulingSigner}`);
  }

  const edge = await publicClient.readContract({
    address: deployments.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: "getEdge",
    args: [edgeId],
  });
  if (edge.state !== 2 && edge.state !== 4) {
    throw new Error(`Edge ${edgeId} is in state ${edge.state}; rulings apply to CHALLENGED (2) or FROZEN (4) edges only.`);
  }

  const [settled, prevWon] = await publicClient.readContract({
    address: deployments.fastChallengeArbitrator,
    abi: FAST_ARBITRATOR_ABI,
    functionName: "getArbitrationResult",
    args: [edge.arbitrationId],
  });
  if (settled) {
    console.log(
      JSON.stringify({ agent: "demo_arbiter", action: "ruling_already_settled", edgeId, challengerWon: prevWon, tx: null })
    );
  } else {
    const rulingSig = await signFastChallengeRuling(
      rulingAccount,
      deployments.fastChallengeArbitrator,
      deployments.chainId,
      edge.arbitrationId,
      challengerWon,
      edge.witnessHash
    );
    const ruleTx = await wallet.writeContract({
      address: deployments.fastChallengeArbitrator,
      abi: FAST_ARBITRATOR_ABI,
      functionName: "submitRuling",
      args: [edge.arbitrationId, challengerWon, rulingSig],
    });
    await publicClient.waitForTransactionReceipt({ hash: ruleTx });
    console.log(
      JSON.stringify({ agent: "demo_arbiter", action: "submit_ruling", edgeId, challengerWon, trapClass, tx: ruleTx })
    );
  }

  const resTx = await wallet.writeContract({
    address: deployments.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: "resolveChallenge",
    args: [edgeId],
  });
  await publicClient.waitForTransactionReceipt({ hash: resTx });
  console.log(
    JSON.stringify({
      agent: "hunter",
      action: (settled ? prevWon : challengerWon) ? "slash_settled" : "challenge_rejected",
      edgeId,
      trapClass,
      tx: resTx,
    })
  );
}

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const dryRun = args.includes("--dry-run");
  const watch = args.includes("--watch");

  await assertRpcChain();

  // Manual ruling: hunter -- --rule <edgeId> <true|false>
  const ruleIdx = args.indexOf("--rule");
  if (ruleIdx >= 0) {
    const edgeId = args[ruleIdx + 1] as Hex | undefined;
    const won = args[ruleIdx + 2];
    if (!edgeId || !/^0x[0-9a-fA-F]{64}$/.test(edgeId) || (won !== "true" && won !== "false")) {
      throw new Error("Usage: hunter -- --rule <edgeId> <true|false>   (true = challenger wins, false = reject challenge)");
    }
    await ruleAndResolve(edgeId, won === "true", null);
    return;
  }
  // Fork: fork-questions.json; Mainnet (CHAIN_ID=137): mainnet-questions.json
  const qData = loadChainFixtures(CHAIN_ID).questions;

  await scanOnce(dryRun, qData);

  if (watch) {
    console.log(JSON.stringify({ agent: "hunter", action: "watch_started", edgeId: null, trapClass: null, tx: null }));
    // Sequential loop (no overlapping scans while mainnet txs confirm).
    for (;;) {
      await new Promise((r) => setTimeout(r, 5_000));
      await scanOnce(dryRun, qData).catch((err) => console.error("[HunterAgent watch error]", err));
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
