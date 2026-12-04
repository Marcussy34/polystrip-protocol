import type { Hex } from "viem";
import { CTF_ABI, REGISTRY_ABI, VAULT_ABI, loadDeployments } from "@polystrip/shared";
import { makePublicClient, makeWalletClient } from "./clients.js";

const KEEPER_PK = (process.env.DISCOVERY_AGENT_KEY ??
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6") as Hex;

/**
 * Permissionless Settlement Keeper (PRD Section 6.2 #7):
 * Watches active/frozen/closed edges; calls sweepEarlyResolution() when one leg resolves
 * and settleEdge() once both legs resolve.
 */
async function main() {
  const deployments = loadDeployments();
  const publicClient = makePublicClient();
  const { wallet } = makeWalletClient(KEEPER_PK);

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
    const edge = await publicClient.readContract({
      address: deployments.implicationRegistry,
      abi: REGISTRY_ABI,
      functionName: "getEdge",
      args: [edgeId],
    });

    // ACTIVE (3), FROZEN (4), CLOSED (5)
    if (edge.state < 3 || edge.state > 5) continue;

    const denA = await publicClient.readContract({
      address: deployments.ctf,
      abi: CTF_ABI,
      functionName: "payoutDenominator",
      args: [edge.conditionIdA],
    });
    const denB = await publicClient.readContract({
      address: deployments.ctf,
      abi: CTF_ABI,
      functionName: "payoutDenominator",
      args: [edge.conditionIdB],
    });

    if (denA > 0n && denB > 0n) {
      const tx = await wallet.writeContract({
        address: deployments.polyStripVault,
        abi: VAULT_ABI,
        functionName: "settleEdge",
        args: [edgeId],
      });
      await publicClient.waitForTransactionReceipt({ hash: tx });
      console.log(`[SettlementKeeper] Settled edge ${edgeId} | tx: ${tx}`);
    } else if (denA > 0n || denB > 0n) {
      try {
        const tx = await wallet.writeContract({
          address: deployments.polyStripVault,
          abi: VAULT_ABI,
          functionName: "sweepEarlyResolution",
          args: [edgeId],
        });
        await publicClient.waitForTransactionReceipt({ hash: tx });
        console.log(`[SettlementKeeper] Swept early leg on edge ${edgeId} | tx: ${tx}`);
      } catch {
        console.log(`[SettlementKeeper] Early leg on edge ${edgeId} paid $0; waiting for other leg.`);
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
