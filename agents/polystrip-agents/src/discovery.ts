import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { keccak256, toBytes, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  ERC20_ABI,
  REGISTRY_ABI,
  auditImplicationPair,
  loadDeployments,
  signClobQuote,
} from "@polystrip/shared";
import { makePublicClient, makeWalletClient, readOnchainAncillaryData } from "./clients.js";

const DISCOVERY_PK = (process.env.DISCOVERY_AGENT_KEY ??
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6") as Hex;
const QUOTE_SIGNER_PK = (process.env.QUOTE_SIGNER_KEY ??
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d") as Hex;

interface MarketFixture {
  id: string;
  title: string;
  conditionId: Hex;
  questionId: Hex;
  expectedEndUnix: number;
}

async function main() {
  const args = process.argv.slice(2);
  const careless = args.includes("--careless");
  const activate = args.includes("--activate");
  const dryRun = args.includes("--dry-run");

  const deployments = loadDeployments();
  const publicClient = makePublicClient();
  const { account, wallet } = makeWalletClient(DISCOVERY_PK);

  const dir = path.dirname(fileURLToPath(import.meta.url));
  const fixturesDir = path.resolve(dir, "../../../packages/shared/src/fixtures");
  const qData = JSON.parse(fs.readFileSync(path.join(fixturesDir, "fork-questions.json"), "utf8")) as {
    markets: MarketFixture[];
  };
  const quoteData = JSON.parse(fs.readFileSync(path.join(fixturesDir, "fork-quotes.json"), "utf8")) as {
    pairs: Record<string, { askYesB: number; askNoA: number }>;
  };

  // Beat 1 (--careless): plants real DATE_MISMATCH trap (Dec 5 >$1,800 => Dec 4 >$1,600)
  // Beat 2 (honest): proposes clean Dec 4 >$1,800 => Dec 4 >$1,600 pair
  const marketA = qData.markets.find((m) => m.id === (careless ? "eth-dec5-1800-trap" : "eth-dec4-1800"))!;
  const marketB = qData.markets.find((m) => m.id === "eth-dec4-1600")!;

  const ancA = await readOnchainAncillaryData(deployments.umaCtfAdapter, marketA.questionId);
  const ancB = await readOnchainAncillaryData(deployments.umaCtfAdapter, marketB.questionId);

  const edgeId = await publicClient.readContract({
    address: deployments.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: "computeEdgeId",
    args: [marketA.conditionId, marketB.conditionId],
  });

  if (!careless) {
    const audit = auditImplicationPair(edgeId, ancA, ancB);
    if (!audit.validImplication) {
      console.log(`[DiscoveryAgent] Refusing invalid pair (${audit.trapClass}): ${audit.reason}`);
      return;
    }
    console.log(`[DiscoveryAgent] Verified valid pair: ${audit.reason}`);
  } else {
    console.log(`[DiscoveryAgent --careless] Planting DATE_MISMATCH trap: ${marketA.title} => ${marketB.title}`);
  }

  const evidencePayload = {
    schema: "polystrip.edge.v1",
    claim: "A => B",
    a: { conditionId: marketA.conditionId, questionId: marketA.questionId, adapter: deployments.umaCtfAdapter },
    b: { conditionId: marketB.conditionId, questionId: marketB.questionId, adapter: deployments.umaCtfAdapter },
    carelessMode: careless,
  };
  const evidenceHash = keccak256(toBytes(JSON.stringify(evidencePayload)));

  if (dryRun) {
    console.log("[DiscoveryAgent --dry-run] Would propose edgeId:", edgeId, "evidenceHash:", evidenceHash);
    return;
  }

  // Approve USDC.e proposal bond ($5)
  const approveHash = await wallet.writeContract({
    address: deployments.usdcE,
    abi: ERC20_ABI,
    functionName: "approve",
    args: [deployments.implicationRegistry, 50_000_000n],
  });
  await publicClient.waitForTransactionReceipt({ hash: approveHash });

  const block = await publicClient.getBlock();
  const expectedEnd = block.timestamp + 2n * 86400n;
  const disputeBuffer = 2n * 86400n;

  const proposeHash = await wallet.writeContract({
    address: deployments.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: "proposeEdge",
    args: [marketA.conditionId, marketB.conditionId, expectedEnd, expectedEnd, disputeBuffer, evidenceHash],
  });
  await publicClient.waitForTransactionReceipt({ hash: proposeHash });
  console.log(`[DiscoveryAgent] Proposed edge ${edgeId} | tx: ${proposeHash}`);

  if (activate && !careless) {
    // Advance Anvil time past warmupPeriod (300s) and sign fixed fork ClobQuote
    await publicClient.request({ method: "evm_increaseTime" as any, params: [305] as any });
    await publicClient.request({ method: "evm_mine" as any, params: [] as any });
    const latest = await publicClient.getBlock();
    const pairQuote = quoteData.pairs["eth-dec4-1800=>eth-dec4-1600"];
    const quoteAccount = privateKeyToAccount(QUOTE_SIGNER_PK);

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
      args: [edgeId, 30_000_000n, quote, sig],
    });
    await publicClient.waitForTransactionReceipt({ hash: actHash });
    console.log(`[DiscoveryAgent] Activated edge ${edgeId} (cap $30) | tx: ${actHash}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
