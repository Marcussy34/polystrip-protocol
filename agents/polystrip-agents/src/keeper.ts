import { CTF_ABI, REGISTRY_ABI, VAULT_ABI, loadDeployments } from "@polystrip/shared";
import { agentKey, assertRpcChain, makePublicClient, makeWalletClient } from "./clients.js";

// Permissionless keeper: any funded key works; reuses the Discovery key (required from env on mainnet).
const KEEPER_PK = agentKey("DISCOVERY_AGENT_KEY", "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6");

/**
 * Permissionless Settlement Keeper (PRD Section 6.2 #7):
 * Watches active/frozen/closed edges; calls sweepEarlyResolution() when one leg resolves
 * and settleEdge() once both legs resolve.
 */
async function main() {
  await assertRpcChain();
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
      console.log(JSON.stringify({ agent: "keeper", action: "settle_edge", edgeId, trapClass: null, tx }));
    } else if (denA > 0n || denB > 0n) {
      try {
        const tx = await wallet.writeContract({
          address: deployments.polyStripVault,
          abi: VAULT_ABI,
          functionName: "sweepEarlyResolution",
          args: [edgeId],
        });
        await publicClient.waitForTransactionReceipt({ hash: tx });
        console.log(JSON.stringify({ agent: "keeper", action: "sweep_early", edgeId, trapClass: null, tx }));
      } catch (err: any) {
        const msg = String(err?.shortMessage ?? err?.message ?? err);
        const isNothingToSweep = msg.includes("NothingToSweep") || msg.includes("0x");
        console.log(
          JSON.stringify({
            agent: "keeper",
            action: isNothingToSweep ? "sweep_skipped_zero_payout" : "sweep_reverted",
            edgeId,
            trapClass: null,
            tx: null,
            reason: msg.slice(0, 160),
          })
        );
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
