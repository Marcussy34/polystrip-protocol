import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { keccak256, toBytes, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  ERC20_ABI,
  FAST_ARBITRATOR_ABI,
  REGISTRY_ABI,
  auditImplicationPair,
  generateLlmExplanation,
  loadDeployments,
  signFastChallengeRuling,
} from "@polystrip/shared";
import {
  makePublicClient,
  makeWalletClient,
  readOnchainAncillaryData,
  readOnchainClarifications,
} from "./clients.js";

const HUNTER_PK = (process.env.HUNTER_AGENT_KEY ??
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a") as Hex;
const RULING_SIGNER_PK = (process.env.RULING_SIGNER_KEY ??
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a") as Hex;

interface QuestionFixtures {
  creator: Address;
  markets: Array<{ conditionId: Hex; questionId: Hex; title: string }>;
}

const seen = new Set<string>();

async function scanOnce(dryRun: boolean, qData: QuestionFixtures) {
  const deployments = loadDeployments();
  const publicClient = makePublicClient();
  const { wallet } = makeWalletClient(HUNTER_PK);
  const rulingAccount = privateKeyToAccount(RULING_SIGNER_PK);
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

    // 1. Hunter approves $5 challenge bond and submits challengeEdge
    const appTx = await wallet.writeContract({
      address: deployments.usdcE,
      abi: ERC20_ABI,
      functionName: "approve",
      args: [deployments.implicationRegistry, 50_000_000n],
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

    // 2. Independent DemoArbiter (rulingSigner) signs FastChallengeRuling and submits it
    const updated = await publicClient.readContract({
      address: deployments.implicationRegistry,
      abi: REGISTRY_ABI,
      functionName: "getEdge",
      args: [edgeId],
    });
    const rulingSig = await signFastChallengeRuling(
      rulingAccount,
      deployments.fastChallengeArbitrator,
      deployments.chainId,
      updated.arbitrationId,
      true,
      witnessHash
    );
    const ruleTx = await wallet.writeContract({
      address: deployments.fastChallengeArbitrator,
      abi: FAST_ARBITRATOR_ABI,
      functionName: "submitRuling",
      args: [updated.arbitrationId, true, rulingSig],
    });
    await publicClient.waitForTransactionReceipt({ hash: ruleTx });
    console.log(
      JSON.stringify({ agent: "demo_arbiter", action: "submit_ruling", edgeId, trapClass: audit.trapClass, tx: ruleTx })
    );

    // 3. Settle challenge and collect $5 net slashing bounty
    const resTx = await wallet.writeContract({
      address: deployments.implicationRegistry,
      abi: REGISTRY_ABI,
      functionName: "resolveChallenge",
      args: [edgeId],
    });
    await publicClient.waitForTransactionReceipt({ hash: resTx });
    console.log(
      JSON.stringify({ agent: "hunter", action: "slash_settled", edgeId, trapClass: audit.trapClass, tx: resTx })
    );
  }
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const watch = process.argv.includes("--watch");

  const dir = path.dirname(fileURLToPath(import.meta.url));
  const fixturesPath = path.resolve(dir, "../../../packages/shared/src/fixtures/fork-questions.json");
  const qData = JSON.parse(fs.readFileSync(fixturesPath, "utf8")) as QuestionFixtures;

  await scanOnce(dryRun, qData);

  if (watch) {
    console.log(JSON.stringify({ agent: "hunter", action: "watch_started", edgeId: null, trapClass: null, tx: null }));
    setInterval(() => {
      scanOnce(dryRun, qData).catch((err) => console.error("[HunterAgent watch error]", err));
    }, 5_000);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
