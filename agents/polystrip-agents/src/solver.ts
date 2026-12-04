import type { Hex } from "viem";
import {
  ERC20_ABI,
  UNWIND_ROUTER_ABI,
  VAULT_ABI,
  evaluateUnwindProfitability,
  loadDeployments,
  signSpreadPermit,
  signUnwindIntent,
} from "@polystrip/shared";
import { makePublicClient, makeWalletClient } from "./clients.js";

const SOLVER_PK = (process.env.SOLVER_AGENT_KEY ??
  "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba") as Hex;
const TRADER_PK = (process.env.TRADER_KEY ??
  "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e") as Hex;

/**
 * Exit Solver Agent: evaluates profitability net of Polymarket taker fees (C * rate * p * (1 - p))
 * and fills a trader's gasless EIP-712 UnwindIntent + ERC-2612 permit atomically.
 * Usage: pnpm --filter @polystrip/agents solver -- <edgeId> [spreadAmount6Dec]
 */
async function main() {
  const edgeId = process.argv[2] as Hex | undefined;
  const spreadAmount = BigInt(process.argv[3] ?? "10000000"); // default 10 shares
  if (!edgeId) {
    console.error("Usage: tsx src/solver.ts <edgeId> [spreadAmount6Dec]");
    process.exit(1);
  }

  const deployments = loadDeployments();
  const publicClient = makePublicClient();
  const { account: traderAccount } = makeWalletClient(TRADER_PK);
  const { wallet: solverWallet } = makeWalletClient(SOLVER_PK);

  const spreadToken = await publicClient.readContract({
    address: deployments.polyStripVault,
    abi: VAULT_ABI,
    functionName: "getSpreadToken",
    args: [edgeId],
  });

  // Evaluate profitability against live/fixture bids ($0.190 YES_B + $0.980 NO_A = $1.170)
  const minUsdcOut = (spreadAmount * 130_000n) / 1_000_000n; // $0.13/share net payout to trader
  const check = evaluateUnwindProfitability({
    spreadAmount,
    bidYesB: 190_000n,
    bidNoA: 980_000n,
    minUsdcOut,
  });

  console.log("[ExitSolverAgent] Profitability check:", {
    profitable: check.profitable,
    grossProceedsUsdc: check.grossProceedsUsdc.toString(),
    takerFeesUsdc: check.takerFeesUsdc.toString(),
    expectedSolverProfitUsdc: check.expectedSolverProfitUsdc.toString(),
  });

  if (!check.profitable) {
    console.log("[ExitSolverAgent] Declining unprofitable unwind intent.");
    return;
  }

  const block = await publicClient.getBlock();
  const deadline = block.timestamp + 600n;
  const nonce = BigInt(Date.now());

  const intent = {
    trader: traderAccount.address,
    edgeId,
    spreadAmount,
    minUsdcOut,
    deadline,
    nonce,
  };
  const intentSig = await signUnwindIntent(traderAccount, deployments.intentUnwindRouter, deployments.chainId, intent);

  const permitNonce = await publicClient.readContract({
    address: spreadToken,
    abi: ERC20_ABI,
    functionName: "nonces",
    args: [traderAccount.address],
  });
  const tokenName = await publicClient.readContract({
    address: spreadToken,
    abi: ERC20_ABI,
    functionName: "name",
  });
  const permitSig = await signSpreadPermit(
    traderAccount,
    spreadToken,
    tokenName,
    deployments.chainId,
    deployments.intentUnwindRouter,
    spreadAmount,
    permitNonce,
    deadline
  );

  // Solver approves par + trader payout and fills gaslessly for trader
  const appTx = await solverWallet.writeContract({
    address: deployments.usdcE,
    abi: ERC20_ABI,
    functionName: "approve",
    args: [deployments.intentUnwindRouter, spreadAmount + minUsdcOut],
  });
  await publicClient.waitForTransactionReceipt({ hash: appTx });

  const fillTx = await solverWallet.writeContract({
    address: deployments.intentUnwindRouter,
    abi: UNWIND_ROUTER_ABI,
    functionName: "fillUnwind",
    args: [intent, intentSig, permitSig, minUsdcOut],
  });
  await publicClient.waitForTransactionReceipt({ hash: fillTx });
  console.log(`[ExitSolverAgent] Filled gasless UnwindIntent! Trader paid ${minUsdcOut} USDC.e | tx: ${fillTx}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
