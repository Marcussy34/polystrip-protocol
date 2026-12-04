import { encodeFunctionData, type Hex } from "viem";
import { CTF_ABI, loadDeployments } from "@polystrip/shared";
import { makePublicClient } from "./clients.js";

/**
 * Fork Resolution Helper (Anvil-only):
 * Impersonates Polymarket's real UmaCtfAdapter (0x65070BE9...) on the local Anvil fork
 * to call ctf.reportPayouts(questionId, payouts) for Beat 2 clean resolution or Beat 3 [1,1] 50/50 split.
 *
 * Usage: tsx src/fork-resolve.ts <questionId> <yesNum> <noNum>
 * Example (YES):   tsx src/fork-resolve.ts 0x3d36... 1 0
 * Example (NO):    tsx src/fork-resolve.ts 0xfd31... 0 1
 * Example (50/50): tsx src/fork-resolve.ts 0x3d36... 1 1
 */
async function main() {
  const [questionId, yesStr, noStr] = process.argv.slice(2).filter((a) => a !== "--");
  if (!questionId || yesStr === undefined || noStr === undefined) {
    console.error("Usage: tsx src/fork-resolve.ts <questionId> <yesNum> <noNum>");
    process.exit(1);
  }

  const deployments = loadDeployments();
  const client = makePublicClient();
  const payouts = [BigInt(yesStr), BigInt(noStr)];

  await client.request({
    method: "anvil_setBalance" as any,
    params: [deployments.umaCtfAdapter, "0x56bc75e2d63100000"] as any,
  });
  await client.request({
    method: "anvil_impersonateAccount" as any,
    params: [deployments.umaCtfAdapter] as any,
  });

  const data = encodeFunctionData({
    abi: CTF_ABI,
    functionName: "reportPayouts",
    args: [questionId as Hex, payouts],
  });

  const txHash = (await client.request({
    method: "eth_sendTransaction" as any,
    params: [{ from: deployments.umaCtfAdapter, to: deployments.ctf, data }] as any,
  })) as Hex;

  await client.waitForTransactionReceipt({ hash: txHash });
  await client.request({
    method: "anvil_stopImpersonatingAccount" as any,
    params: [deployments.umaCtfAdapter] as any,
  });

  console.log(`[ForkResolve] Reported payouts [${yesStr}, ${noStr}] for ${questionId} | tx: ${txHash}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
