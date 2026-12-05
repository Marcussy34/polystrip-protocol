import type { Hex } from "viem";
import { CTF_ABI, ERC20_ABI, REGISTRY_ABI, VAULT_ABI, loadDeployments } from "@polystrip/shared";
import { IS_MAINNET, agentKey, assertRpcChain, makePublicClient, makeWalletClient } from "./clients.js";

// Mainnet: TRADER_KEY required from env (Anvil keys refused) for the CLI live-demo path.
const TRADER_PK = agentKey("TRADER_KEY", "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e");

/**
 * Trader demo helper:
 *  - Default mode: approves CTF, splits both legs of `edgeId`, and strips `amount` (default 10 shares = 10_000_000).
 *  - `--claim` mode: calls `claimSpread(edgeId, balance)` after settlement so trader collects pSpread winnings.
 *
 * Usage:
 *   pnpm --filter @polystrip/agents demo-strip -- <edgeId> [amount6Dec]
 *   pnpm --filter @polystrip/agents demo-strip -- <edgeId> --claim
 */
async function main() {
  const args = process.argv.slice(2);
  const edgeId = args.find((a) => a.startsWith("0x")) as Hex | undefined;
  const claimMode = args.includes("--claim");
  const amtArg = args.find((a) => /^\d+$/.test(a));
  // Mainnet default is the $5 minStrip: edge cap is <= 2x a small Junior tranche (~$8-10), so 10 shares would exceed it.
  const amount = BigInt(amtArg ?? (IS_MAINNET ? "5000000" : "10000000"));

  if (!edgeId) {
    console.error("Usage: tsx src/demo-strip.ts <edgeId> [amount6Dec | --claim]");
    process.exit(1);
  }

  await assertRpcChain();
  const deployments = loadDeployments();
  const publicClient = makePublicClient();
  const { account, wallet } = makeWalletClient(TRADER_PK);

  if (claimMode) {
    const spreadToken = await publicClient.readContract({
      address: deployments.polyStripVault,
      abi: VAULT_ABI,
      functionName: "getSpreadToken",
      args: [edgeId],
    });
    const bal = await publicClient.readContract({
      address: spreadToken,
      abi: ERC20_ABI,
      functionName: "balanceOf",
      args: [account.address],
    });
    if (bal === 0n) {
      console.log(JSON.stringify({ agent: "trader", action: "claim_skipped_zero_balance", edgeId, tx: null }));
      return;
    }
    const tx = await wallet.writeContract({
      address: deployments.polyStripVault,
      abi: VAULT_ABI,
      functionName: "claimSpread",
      args: [edgeId, bal],
    });
    await publicClient.waitForTransactionReceipt({ hash: tx });
    console.log(
      JSON.stringify({ agent: "trader", action: "claim_spread", edgeId, amount: bal.toString(), tx })
    );
    return;
  }

  const edge = await publicClient.readContract({
    address: deployments.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: "getEdge",
    args: [edgeId],
  });

  if (IS_MAINNET) {
    if (edge.state !== 3) throw new Error(`Edge state ${edge.state} is not ACTIVE (3); strip() would revert.`);
    if (amount > edge.maxCapacityUsdc) {
      throw new Error(`amount ${amount} exceeds edge maxCapacityUsdc ${edge.maxCapacityUsdc}; pass a smaller amount.`);
    }
    const bal = await publicClient.readContract({
      address: deployments.usdcE,
      abi: ERC20_ABI,
      functionName: "balanceOf",
      args: [account.address],
    });
    if (bal < amount * 2n) throw new Error(`Trader USDC.e ${bal} < ${amount * 2n} needed to split both legs.`);
  }

  // 1. Approve USDC.e to CTF and split both legs
  const appUsdc = await wallet.writeContract({
    address: deployments.usdcE,
    abi: ERC20_ABI,
    functionName: "approve",
    args: [deployments.ctf, amount * 2n],
  });
  await publicClient.waitForTransactionReceipt({ hash: appUsdc });

  const splitA = await wallet.writeContract({
    address: deployments.ctf,
    abi: CTF_ABI,
    functionName: "splitPosition",
    args: [deployments.usdcE, ("0x" + "00".repeat(32)) as Hex, edge.conditionIdA, [1n, 2n], amount],
  });
  await publicClient.waitForTransactionReceipt({ hash: splitA });

  const splitB = await wallet.writeContract({
    address: deployments.ctf,
    abi: CTF_ABI,
    functionName: "splitPosition",
    args: [deployments.usdcE, ("0x" + "00".repeat(32)) as Hex, edge.conditionIdB, [1n, 2n], amount],
  });
  await publicClient.waitForTransactionReceipt({ hash: splitB });

  // 2. Approve CTF to PolyStripVault and strip()
  const appCtf = await wallet.writeContract({
    address: deployments.ctf,
    abi: CTF_ABI,
    functionName: "setApprovalForAll",
    args: [deployments.polyStripVault, true],
  });
  await publicClient.waitForTransactionReceipt({ hash: appCtf });

  const [previewAdv] = await publicClient.readContract({
    address: deployments.polyStripVault,
    abi: VAULT_ABI,
    functionName: "previewStrip",
    args: [edgeId, amount],
  });

  const stripTx = await wallet.writeContract({
    address: deployments.polyStripVault,
    abi: VAULT_ABI,
    functionName: "strip",
    args: [edgeId, amount, previewAdv],
  });
  await publicClient.waitForTransactionReceipt({ hash: stripTx });

  console.log(
    JSON.stringify({
      agent: "trader",
      action: "strip",
      edgeId,
      amount: amount.toString(),
      advanceUsdc: previewAdv.toString(),
      tx: stripTx,
    })
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
