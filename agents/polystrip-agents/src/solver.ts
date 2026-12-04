import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Hex } from "viem";
import {
  ERC20_ABI,
  REGISTRY_ABI,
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

interface QuoteFixture {
  pairs: Record<
    string,
    { conditionIdA: Hex; conditionIdB: Hex; askYesB: number; askNoA: number; bidYesB: number; bidNoA: number }
  >;
}

/**
 * Exit Solver Agent: looks up live/fixture bids from fork-quotes.json for the edge's pair,
 * verifies profitability net of Polymarket taker fees (C * rate * p * (1 - p)),
 * and fills a trader's gasless EIP-712 UnwindIntent + ERC-2612 permit atomically.
 *
 * Usage: pnpm --filter @polystrip/agents solver -- <edgeId> [spreadAmount6Dec]
 */
async function main() {
  const positional = process.argv.slice(2).filter((a) => a !== "--");
  const edgeId = positional[0] as Hex | undefined;
  const spreadAmount = BigInt(positional[1] ?? "5000000"); // default 5 shares (half of 10-share strip)
  if (!edgeId) {
    console.error("Usage: tsx src/solver.ts <edgeId> [spreadAmount6Dec]");
    process.exit(1);
  }

  const deployments = loadDeployments();
  const publicClient = makePublicClient();
  const { account: traderAccount } = makeWalletClient(TRADER_PK);
  const { wallet: solverWallet } = makeWalletClient(SOLVER_PK);

  const edge = await publicClient.readContract({
    address: deployments.implicationRegistry,
    abi: REGISTRY_ABI,
    functionName: "getEdge",
    args: [edgeId],
  });

  // Read bidYesB / bidNoA from fork-quotes.json matching this edge's (conditionIdA, conditionIdB)
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const quotesPath = path.resolve(dir, "../../../packages/shared/src/fixtures/fork-quotes.json");
  const quoteFixtures = JSON.parse(fs.readFileSync(quotesPath, "utf8")) as QuoteFixture;
  const matched = Object.values(quoteFixtures.pairs).find(
    (p) =>
      p.conditionIdA.toLowerCase() === edge.conditionIdA.toLowerCase() &&
      p.conditionIdB.toLowerCase() === edge.conditionIdB.toLowerCase()
  );
  if (!matched) {
    throw new Error(`No quote fixture found for edge ${edgeId}`);
  }

  const bidYesB = BigInt(matched.bidYesB);
  const bidNoA = BigInt(matched.bidNoA);

  const spreadToken = await publicClient.readContract({
    address: deployments.polyStripVault,
    abi: VAULT_ABI,
    functionName: "getSpreadToken",
    args: [edgeId],
  });

  const minUsdcOut = (spreadAmount * 130_000n) / 1_000_000n; // $0.13/share net payout to trader
  const check = evaluateUnwindProfitability({
    spreadAmount,
    bidYesB,
    bidNoA,
    minUsdcOut,
  });

  if (!check.profitable) {
    console.log(
      JSON.stringify({ agent: "solver", action: "declined_unprofitable", edgeId, trapClass: null, tx: null })
    );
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
  console.log(
    JSON.stringify({
      agent: "solver",
      action: "fill_unwind",
      edgeId,
      trapClass: null,
      tx: fillTx,
      usdcToTrader: minUsdcOut.toString(),
    })
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
