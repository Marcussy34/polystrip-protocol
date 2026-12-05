import fs from "node:fs";
import { verifyTypedData, type Address, type Hex } from "viem";
import {
  ERC20_ABI,
  REGISTRY_ABI,
  UNWIND_ROUTER_ABI,
  VAULT_ABI,
  evaluateUnwindProfitability,
  loadChainFixtures,
  loadDeployments,
  signSpreadPermit,
  signUnwindIntent,
  type UnwindIntentInput,
} from "@polystrip/shared";
import { CHAIN_ID, IS_MAINNET, LIVE_MARKETS, agentKey, assertRpcChain, makePublicClient, makeWalletClient } from "./clients.js";
import { resolvePairQuote } from "./polymarket.js";

const SOLVER_PK = agentKey("SOLVER_AGENT_KEY", "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba");
const FORK_TRADER_DEFAULT_PK = "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e" as Hex;

/** Solver's minimum margin kept on every fill (6-dec). */
const SOLVER_MARGIN_USDC = BigInt(process.env.SOLVER_MARGIN_USDC ?? "20000"); // $0.02

/**
 * Signed trader intent produced in the browser wallet (mainnet). Numbers may be strings or numbers.
 * {
 *   "intent":   { "trader", "edgeId", "spreadAmount", "minUsdcOut", "deadline", "nonce" },
 *   "intentSig": "0x...",
 *   "permitSig": { "deadline", "v", "r", "s" }
 * }
 */
interface SignedIntentJson {
  intent: { trader: Address; edgeId: Hex; spreadAmount: string | number; minUsdcOut: string | number; deadline: string | number; nonce: string | number };
  intentSig: Hex;
  permitSig: { deadline: string | number; v: number | string; r: Hex; s: Hex };
}

function readSignedIntent(src: string): SignedIntentJson {
  const raw = src === "-" ? fs.readFileSync(0, "utf8") : fs.readFileSync(src, "utf8");
  const j = JSON.parse(raw) as SignedIntentJson;
  if (!j?.intent || !j.intentSig || !j.permitSig) throw new Error("Signed intent JSON must contain intent, intentSig, permitSig");
  return j;
}

function usage(): never {
  console.error(
    [
      "Usage:",
      "  fork:    solver -- <edgeId> [spreadAmount6Dec]          (signs for the demo trader with TRADER_KEY, as before)",
      "  mainnet: solver -- --quote <edgeId> [spreadAmount6Dec]  (fair trader payout from live bids; default 2 shares)",
      "  mainnet: solver -- --intent <file.json | ->             (fill a browser-signed UnwindIntent + permit)",
      "  mainnet: add --allow-snapshot to accept the build-time quote snapshot if live Gamma/CLOB fails (default: refuse)",
    ].join("\n")
  );
  process.exit(1);
}

/**
 * Exit Solver Agent: prices the unwind from Polymarket bids (live on mainnet, fixture on fork),
 * verifies profitability net of Polymarket taker fees (C * rate * p * (1 - p)),
 * and fills a trader's gasless EIP-712 UnwindIntent + ERC-2612 permit atomically.
 */
async function main() {
  const rawArgs = process.argv.slice(2).filter((a) => a !== "--");
  // Mainnet refuses the build-time quote snapshot unless explicitly allowed (stale bids => wrong fair value).
  const allowSnapshot = !IS_MAINNET || rawArgs.includes("--allow-snapshot");
  const args = rawArgs.filter((a) => a !== "--allow-snapshot");
  await assertRpcChain();
  const deployments = loadDeployments();
  const fixtures = loadChainFixtures(CHAIN_ID);
  const publicClient = makePublicClient();
  const { account: solverAccount, wallet: solverWallet } = makeWalletClient(SOLVER_PK);

  const intentIdx = args.indexOf("--intent");
  const quoteIdx = args.indexOf("--quote");

  async function bidsFor(edgeId: Hex) {
    const edge = await publicClient.readContract({
      address: deployments.implicationRegistry,
      abi: REGISTRY_ABI,
      functionName: "getEdge",
      args: [edgeId],
    });
    // Mainnet: live Polymarket CLOB bids (mainnet-quotes.json fallback only with --allow-snapshot). Fork: fork-quotes.json only.
    // Live-market fork: live CLOB bids first, mainnet-quotes.json snapshot fallback.
    const q = await resolvePairQuote(fixtures, edge.conditionIdA, edge.conditionIdB, IS_MAINNET || LIVE_MARKETS, allowSnapshot);
    return { bidYesB: BigInt(q.bidYesB), bidNoA: BigInt(q.bidNoA), origin: q.origin, note: q.note };
  }

  /** Fair payout to trader = spread * (bidYesB + bidNoA - 1) - taker fees - solver margin. */
  function fairPayout(spreadAmount: bigint, bidYesB: bigint, bidNoA: bigint) {
    const ev = evaluateUnwindProfitability({ spreadAmount, bidYesB, bidNoA, minUsdcOut: 0n, minSolverMarginUsdc: SOLVER_MARGIN_USDC });
    const fair = ev.maxUsdcToTrader - SOLVER_MARGIN_USDC;
    return { fair: fair > 0n ? fair : 0n, ev };
  }

  // ------------------------------------------------------------------ mainnet: quote only
  if (quoteIdx >= 0) {
    const edgeId = args[quoteIdx + 1] as Hex | undefined;
    if (!edgeId) usage();
    const spreadAmount = BigInt(args[quoteIdx + 2] ?? (IS_MAINNET ? "2000000" : "5000000"));
    const b = await bidsFor(edgeId);
    const { fair, ev } = fairPayout(spreadAmount, b.bidYesB, b.bidNoA);
    console.log(
      JSON.stringify({
        agent: "solver",
        action: "quote_unwind",
        edgeId,
        spreadAmount: spreadAmount.toString(),
        bidYesB: b.bidYesB.toString(),
        bidNoA: b.bidNoA.toString(),
        quoteOrigin: b.origin,
        takerFeesUsdc: ev.takerFeesUsdc.toString(),
        solverMarginUsdc: SOLVER_MARGIN_USDC.toString(),
        fairUsdcToTrader: fair.toString(),
        ...(b.note ? { note: b.note } : {}),
      })
    );
    return;
  }

  // ------------------------------------------------------------------ resolve intent (browser-signed or fork demo trader)
  let intent: UnwindIntentInput;
  let intentSig: Hex;
  let permitSig: { deadline: bigint; v: number; r: Hex; s: Hex };
  let usdcToTrader: bigint;

  if (intentIdx >= 0) {
    const src = args[intentIdx + 1];
    if (!src) usage();
    const j = readSignedIntent(src);
    intent = {
      trader: j.intent.trader,
      edgeId: j.intent.edgeId,
      spreadAmount: BigInt(j.intent.spreadAmount),
      minUsdcOut: BigInt(j.intent.minUsdcOut),
      deadline: BigInt(j.intent.deadline),
      nonce: BigInt(j.intent.nonce),
    };
    intentSig = j.intentSig;
    permitSig = { deadline: BigInt(j.permitSig.deadline), v: Number(j.permitSig.v), r: j.permitSig.r, s: j.permitSig.s };

    if (intent.minUsdcOut === 0n) throw new Error("Refusing intent with minUsdcOut = 0 (trader would be unprotected).");
    if (intent.spreadAmount === 0n) throw new Error("Intent spreadAmount is 0.");
    const blk = await publicClient.getBlock();
    if (intent.deadline <= blk.timestamp) throw new Error(`Intent expired (deadline ${intent.deadline} <= block ${blk.timestamp}).`);

    const validSig = await verifyTypedData({
      address: intent.trader,
      domain: { name: "PolyStripUnwindRouter", version: "1", chainId: deployments.chainId, verifyingContract: deployments.intentUnwindRouter },
      types: {
        UnwindIntent: [
          { name: "trader", type: "address" },
          { name: "edgeId", type: "bytes32" },
          { name: "spreadAmount", type: "uint256" },
          { name: "minUsdcOut", type: "uint256" },
          { name: "deadline", type: "uint256" },
          { name: "nonce", type: "uint256" },
        ],
      },
      primaryType: "UnwindIntent",
      message: intent,
      signature: intentSig,
    });
    if (!validSig) throw new Error("UnwindIntent signature does not recover to intent.trader (wrong chain/router or tampered JSON).");

    const used = await publicClient.readContract({
      address: deployments.intentUnwindRouter,
      abi: UNWIND_ROUTER_ABI,
      functionName: "isNonceUsed",
      args: [intent.trader, intent.nonce],
    });
    if (used) throw new Error(`Intent nonce ${intent.nonce} already used.`);

    const b = await bidsFor(intent.edgeId);
    const { fair } = fairPayout(intent.spreadAmount, b.bidYesB, b.bidNoA);
    if (fair < intent.minUsdcOut) {
      console.log(
        JSON.stringify({
          agent: "solver",
          action: "declined_unprofitable",
          edgeId: intent.edgeId,
          minUsdcOut: intent.minUsdcOut.toString(),
          fairUsdcToTrader: fair.toString(),
          quoteOrigin: b.origin,
          trapClass: null,
          tx: null,
        })
      );
      return;
    }
    usdcToTrader = fair; // pay the full fair value (>= trader's signed minimum)
  } else {
    if (IS_MAINNET) {
      // Mainnet: the trader signs in their browser wallet; the solver never holds TRADER_KEY.
      console.error("On Polygon Mainnet the solver only fills browser-signed intents (--intent) or prices them (--quote).");
      usage();
    }
    // ---------------- fork demo path (unchanged): sign for the demo trader with TRADER_KEY
    const edgeId = args[0] as Hex | undefined;
    if (!edgeId) usage();
    const spreadAmount = BigInt(args[1] ?? "5000000"); // default 5 shares (half of 10-share strip)
    const TRADER_PK = agentKey("TRADER_KEY", FORK_TRADER_DEFAULT_PK);
    const { account: traderAccount } = makeWalletClient(TRADER_PK);

    const b = await bidsFor(edgeId);
    let minUsdcOut: bigint;
    let livePayout: bigint | undefined;
    if (LIVE_MARKETS) {
      // Live-market fork: pay the fair value from live Polymarket bids (net of taker fees + solver margin);
      // the demo trader signs a minimum 2% under it.
      const { fair, ev } = fairPayout(spreadAmount, b.bidYesB, b.bidNoA);
      if (fair === 0n) {
        console.log(JSON.stringify({ agent: "solver", action: "declined_unprofitable", edgeId, quoteOrigin: b.origin, trapClass: null, tx: null }));
        return;
      }
      livePayout = fair;
      minUsdcOut = fair - fair / 50n;
      console.log(
        JSON.stringify({
          agent: "solver",
          action: "quote_unwind",
          edgeId,
          spreadAmount: spreadAmount.toString(),
          bidYesB: b.bidYesB.toString(),
          bidNoA: b.bidNoA.toString(),
          quoteOrigin: b.origin,
          takerFeesUsdc: ev.takerFeesUsdc.toString(),
          solverMarginUsdc: SOLVER_MARGIN_USDC.toString(),
          fairUsdcToTrader: fair.toString(),
          minUsdcOut: minUsdcOut.toString(),
          ...(b.note ? { note: b.note } : {}),
        })
      );
    } else {
      minUsdcOut = (spreadAmount * 130_000n) / 1_000_000n; // $0.13/share net payout to trader (fork fixture)
      const check = evaluateUnwindProfitability({ spreadAmount, bidYesB: b.bidYesB, bidNoA: b.bidNoA, minUsdcOut });
      if (!check.profitable) {
        console.log(JSON.stringify({ agent: "solver", action: "declined_unprofitable", edgeId, trapClass: null, tx: null }));
        return;
      }
    }

    const spreadToken = await publicClient.readContract({
      address: deployments.polyStripVault,
      abi: VAULT_ABI,
      functionName: "getSpreadToken",
      args: [edgeId],
    });
    const block = await publicClient.getBlock();
    const deadline = block.timestamp + 600n;
    intent = { trader: traderAccount.address, edgeId, spreadAmount, minUsdcOut, deadline, nonce: BigInt(Date.now()) };
    intentSig = await signUnwindIntent(traderAccount, deployments.intentUnwindRouter, deployments.chainId, intent);
    const permitNonce = await publicClient.readContract({
      address: spreadToken,
      abi: ERC20_ABI,
      functionName: "nonces",
      args: [traderAccount.address],
    });
    const tokenName = await publicClient.readContract({ address: spreadToken, abi: ERC20_ABI, functionName: "name" });
    permitSig = await signSpreadPermit(
      traderAccount,
      spreadToken,
      tokenName,
      deployments.chainId,
      deployments.intentUnwindRouter,
      spreadAmount,
      permitNonce,
      deadline
    );
    usdcToTrader = livePayout ?? minUsdcOut;
  }

  // ------------------------------------------------------------------ fill
  const need = intent.spreadAmount + usdcToTrader;
  if (IS_MAINNET) {
    const bal = await publicClient.readContract({
      address: deployments.usdcE,
      abi: ERC20_ABI,
      functionName: "balanceOf",
      args: [solverAccount.address],
    });
    if (bal < need) throw new Error(`Solver USDC.e balance ${bal} < required ${need} (par + trader payout).`);
  }

  const appTx = await solverWallet.writeContract({
    address: deployments.usdcE,
    abi: ERC20_ABI,
    functionName: "approve",
    args: [deployments.intentUnwindRouter, need],
  });
  await publicClient.waitForTransactionReceipt({ hash: appTx });

  const fillTx = await solverWallet.writeContract({
    address: deployments.intentUnwindRouter,
    abi: UNWIND_ROUTER_ABI,
    functionName: "fillUnwind",
    args: [intent, intentSig, permitSig, usdcToTrader],
  });
  await publicClient.waitForTransactionReceipt({ hash: fillTx });
  console.log(
    JSON.stringify({
      agent: "solver",
      action: "fill_unwind",
      edgeId: intent.edgeId,
      trapClass: null,
      tx: fillTx,
      usdcToTrader: usdcToTrader.toString(),
    })
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
