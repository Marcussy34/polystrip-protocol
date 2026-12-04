import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  ERC20_ABI,
  FAST_ARBITRATOR_ABI,
  REGISTRY_ABI,
  auditImplicationPair,
  loadDeployments,
  signFastChallengeRuling,
} from "@polystrip/shared";
import { makePublicClient, makeWalletClient, readOnchainAncillaryData } from "./clients.js";

const HUNTER_PK = (process.env.HUNTER_AGENT_KEY ??
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a") as Hex;
const RULING_SIGNER_PK = (process.env.RULING_SIGNER_KEY ??
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a") as Hex;

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const deployments = loadDeployments();
  const publicClient = makePublicClient();
  const { wallet } = makeWalletClient(HUNTER_PK);
  const rulingAccount = privateKeyToAccount(RULING_SIGNER_PK);

  const dir = path.dirname(fileURLToPath(import.meta.url));
  const fixturesPath = path.resolve(dir, "../../../packages/shared/src/fixtures/fork-questions.json");
  const qData = JSON.parse(fs.readFileSync(fixturesPath, "utf8")) as {
    markets: Array<{ conditionId: Hex; questionId: Hex; title: string }>;
  };
  const qByCond = new Map(qData.markets.map((m) => [m.conditionId.toLowerCase(), m]));

  const count = await publicClient.readContract({
    address: deployments.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: "getEdgeCount",
  });

  console.log(`[HunterAgent] Auditing ${count} registered edges on chain ${deployments.chainId}...`);

  for (let i = 0n; i < count; i++) {
    const edgeId = await publicClient.readContract({
      address: deployments.implicationRegistry,
      abi: REGISTRY_ABI,
      functionName: "edgeIds",
      args: [i],
    });
    const edge = await publicClient.readContract({
      address: deployments.implicationRegistry,
      abi: REGISTRY_ABI,
      functionName: "getEdge",
      args: [edgeId],
    });

    // Only audit PROPOSED (state == 1) edges inside warmup
    if (edge.state !== 1) continue;

    const mA = qByCond.get(edge.conditionIdA.toLowerCase());
    const mB = qByCond.get(edge.conditionIdB.toLowerCase());
    if (!mA || !mB) continue;

    const ancA = await readOnchainAncillaryData(deployments.umaCtfAdapter, mA.questionId);
    const ancB = await readOnchainAncillaryData(deployments.umaCtfAdapter, mB.questionId);
    const audit = auditImplicationPair(edgeId, ancA, ancB);

    if (audit.validImplication) {
      console.log(`[HunterAgent] Edge ${edgeId} PASSED audit: ${audit.reason}`);
      continue;
    }

    console.log(`[HunterAgent] TRAP CAUGHT on edge ${edgeId}! Class: ${audit.trapClass} — ${audit.reason}`);
    console.log(`[HunterAgent] Witness JSON:`, JSON.stringify(audit.witness, null, 2));

    if (dryRun || !audit.witnessHash) continue;

    // 1. Approve challenge bond ($5) & challengeEdge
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
      args: [edgeId, audit.witnessHash],
    });
    await publicClient.waitForTransactionReceipt({ hash: chalTx });
    console.log(`[HunterAgent] Challenged edge ${edgeId} | tx: ${chalTx}`);

    // 2. Read arbitrationId, submit signed FastChallengeRuling (challengerWon = true), and resolveChallenge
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
      audit.witnessHash
    );
    const ruleTx = await wallet.writeContract({
      address: deployments.fastChallengeArbitrator,
      abi: FAST_ARBITRATOR_ABI,
      functionName: "submitRuling",
      args: [updated.arbitrationId, true, rulingSig],
    });
    await publicClient.waitForTransactionReceipt({ hash: ruleTx });

    const resTx = await wallet.writeContract({
      address: deployments.implicationRegistry,
      abi: REGISTRY_ABI,
      functionName: "resolveChallenge",
      args: [edgeId],
    });
    await publicClient.waitForTransactionReceipt({ hash: resTx });
    console.log(`[HunterAgent] Edge ${edgeId} SLASHED & REJECTED! Bond collected (+5 USDC.e net) | tx: ${resTx}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
