import {
  concat,
  encodeFunctionData,
  encodePacked,
  getContractAddress,
  keccak256,
  pad,
  parseAbi,
  type Address,
  type Hex,
} from "viem";
import { CTF_ABI, ERC20_ABI, REGISTRY_ABI, VAULT_ABI, loadDeployments } from "@polystrip/shared";
import { IS_MAINNET, LIVE_MARKETS, assertRpcChain, makePublicClient } from "./clients.js";

/**
 * Live-market fork only (MARKET_SET=live, chain 31337): a REAL Polymarket holder strips their own position.
 *
 * Finds a wallet that holds >= `amount` of both NO(A) and YES(B) of an ACTIVE PolyStrip edge at the fork
 * block, impersonates the EOA that controls it (anvil_impersonateAccount: no keys, no real funds), and
 * sends setApprovalForAll + strip through the wallet's own entry point:
 *   - Polymarket Proxy Wallet: owner EOA -> ProxyWalletFactory.proxy([setApprovalForAll, strip])
 *     (owner proven by re-deriving the wallet's CREATE2 address from the owner EOA)
 *   - Gnosis Safe (1-of-1): owner EOA -> Safe.execTransaction with an approved-hash signature (v=1)
 *
 * Candidates: known (wallet, owner) hints that were valid around block 98,501,645, plus live holders from
 * data-api.polymarket.com/v2/holders (Safe owners are read onchain via getOwners()). Holdings change over
 * time, so if no candidate holds enough of both legs at the fork block the step is skipped (exit 0).
 *
 * Usage: MARKET_SET=live tsx src/real-wallet-strip.ts <edgeId> [amount6Dec=5000000]
 */

const PROXY_FACTORY = "0xaB45c5A4B0c941a2F231C04C3f49182e1A254052" as Address;
const PROXY_IMPL = "0x44e999d5c2F66Ef0861317f9A4805AC2e90aEB4f" as Address;
const DATA_API = process.env.POLYMARKET_DATA_API_URL ?? "https://data-api.polymarket.com";

/** Polymarket Proxy Wallet -> owner EOA pairs found onchain (ProxyWalletFactory relays) near block 98,501,645. */
const PROXY_HINTS: Array<{ wallet: Address; owner: Address }> = [
  { wallet: "0x74471b41d42905a5ca6ab276a3227baf8a1ceb22", owner: "0x053499dc69ef47c502ef261b3e9879268bdab49f" },
  { wallet: "0xe9c6312464b52aa3eff13d822b003282075995c9", owner: "0x5598dd4d1dd7f9378ab30632010e231ef7f06fe0" },
  { wallet: "0x5a218c7ad04135830a45c41aaed7294df7809318", owner: "0xeb041b23ebb4ff5b8adca5465805b3da4b904765" },
  { wallet: "0x71a70f24538d885d1b45f9cea158a2cdf2e56fcf", owner: "0x4f4da8dd3419e10ac429af61d0dde6e9d48d3d2d" },
  { wallet: "0x8970b56535153baadee991ca25a178ac085636b5", owner: "0xf5f6b515b9cffeb5af1e31f309f53f6a64050d49" },
  { wallet: "0x6d23310833b8634f98c591208b7d08c6b9f491a2", owner: "0xcab654f63260979c6d5b9b1b68fd2de177f4fc91" },
];
/** Gnosis Safe holders seen near block 98,501,645 (owner read onchain at run time). */
const SAFE_HINTS: Address[] = ["0x997cda7b31612e3c394bfb55440619f3f689251e"];

const PROXY_FACTORY_ABI = parseAbi(["function proxy((uint8 typeCode, address to, uint256 value, bytes data)[] calls) payable returns (bytes[])"]);
const SAFE_ABI = parseAbi([
  "function getOwners() view returns (address[])",
  "function getThreshold() view returns (uint256)",
  "function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) payable returns (bool)",
]);

// FactoryLib clone init code used by ProxyWalletFactory (CREATE2 salt = keccak256(owner)).
const CLONE_INIT = concat([
  "0x3d3d606380380380913d393d73",
  PROXY_FACTORY,
  "0x5af4602a57600080fd5b602d8060366000396000f3363d3d373d3d3d363d73",
  PROXY_IMPL,
  "0x5af43d82803e903d91602b57fd5bf3",
  encodeFunctionData({ abi: parseAbi(["function cloneConstructor(bytes)"]), args: ["0x"] }),
]);
function deriveProxyWallet(owner: Address): Address {
  return getContractAddress({
    opcode: "CREATE2",
    from: PROXY_FACTORY,
    salt: keccak256(encodePacked(["address"], [owner])),
    bytecode: CLONE_INIT,
  });
}

async function fetchHolders(conditionId: Hex): Promise<Address[]> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10_000);
    const res = await fetch(`${DATA_API}/v2/holders?condition=${conditionId}&limit=50`, {
      signal: ctrl.signal,
      headers: { accept: "application/json" },
    });
    clearTimeout(t);
    if (!res.ok) return [];
    const j = (await res.json()) as { data?: Array<{ holders?: Array<{ proxy_wallet?: string }> }> };
    return (j.data ?? []).flatMap((tok) => (tok.holders ?? []).map((h) => h.proxy_wallet as Address)).filter(Boolean);
  } catch {
    return [];
  }
}

const fmt = (v: bigint) => (Number(v) / 1e6).toFixed(6);

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const edgeId = args.find((a) => /^0x[0-9a-fA-F]{64}$/.test(a)) as Hex | undefined;
  const amount = BigInt(args.find((a) => /^\d+$/.test(a)) ?? "5000000");
  if (!edgeId) {
    console.error("Usage: MARKET_SET=live tsx src/real-wallet-strip.ts <edgeId> [amount6Dec]");
    process.exit(1);
  }
  if (IS_MAINNET || process.env.CHAIN_ID === "137") throw new Error("real-wallet-strip impersonates accounts: Anvil fork only.");
  if (!LIVE_MARKETS) throw new Error("real-wallet-strip needs MARKET_SET=live (real holders exist only on the live-market fork).");
  const rpcChain = await assertRpcChain();
  if (rpcChain === 137) throw new Error("RPC reports chain 137; refused.");

  const D = loadDeployments();
  const c = makePublicClient();
  const edge = await c.readContract({ address: D.implicationRegistry, abi: REGISTRY_ABI, functionName: "getEdge", args: [edgeId] });
  if (edge.state !== 3) throw new Error(`Edge ${edgeId} is not ACTIVE (state ${edge.state}).`);

  const ZERO = pad("0x", { size: 32 });
  const posId = async (conditionId: Hex, indexSet: bigint) => {
    const coll = await c.readContract({ address: D.ctf, abi: CTF_ABI, functionName: "getCollectionId", args: [ZERO, conditionId, indexSet] });
    return c.readContract({ address: D.ctf, abi: CTF_ABI, functionName: "getPositionId", args: [D.usdcE, coll] });
  };
  const noA = await posId(edge.conditionIdA, 2n);
  const yesB = await posId(edge.conditionIdB, 1n);
  const bal1155 = (w: Address, id: bigint) => c.readContract({ address: D.ctf, abi: CTF_ABI, functionName: "balanceOf", args: [w, id] });

  // ---- candidate discovery
  const live = [...(await fetchHolders(edge.conditionIdA)), ...(await fetchHolders(edge.conditionIdB))].map((a) => a.toLowerCase() as Address);
  const pool = new Map<string, { wallet: Address; kind: "proxy" | "safe" | "unknown"; owner?: Address }>();
  for (const h of PROXY_HINTS) pool.set(h.wallet.toLowerCase(), { wallet: h.wallet, kind: "proxy", owner: h.owner });
  for (const s of SAFE_HINTS) pool.set(s.toLowerCase(), { wallet: s, kind: "safe" });
  for (const w of live) if (!pool.has(w)) pool.set(w, { wallet: w, kind: "unknown" });
  console.log(JSON.stringify({ agent: "real_wallet", action: "candidates", hints: PROXY_HINTS.length + SAFE_HINTS.length, liveHolders: live.length, unique: pool.size }));

  let chosen: { wallet: Address; kind: "proxy" | "safe"; owner: Address; noA: bigint; yesB: bigint } | undefined;
  for (const cand of pool.values()) {
    const [bNo, bYes] = await Promise.all([bal1155(cand.wallet, noA), bal1155(cand.wallet, yesB)]);
    if (bNo < amount || bYes < amount) continue;
    if (cand.kind === "proxy" && cand.owner) {
      if (deriveProxyWallet(cand.owner).toLowerCase() !== cand.wallet.toLowerCase()) continue;
      chosen = { wallet: cand.wallet, kind: "proxy", owner: cand.owner, noA: bNo, yesB: bYes };
      break;
    }
    // Safe? (hint or unknown live holder): 1-of-1 owner can execute with an approved-hash signature.
    try {
      const [owners, threshold] = await Promise.all([
        c.readContract({ address: cand.wallet, abi: SAFE_ABI, functionName: "getOwners" }),
        c.readContract({ address: cand.wallet, abi: SAFE_ABI, functionName: "getThreshold" }),
      ]);
      if (threshold === 1n && owners.length >= 1) {
        chosen = { wallet: cand.wallet, kind: "safe", owner: owners[0], noA: bNo, yesB: bYes };
        break;
      }
    } catch {
      /* not a Safe; Proxy Wallet owners cannot be derived from the wallet address alone */
    }
  }

  if (!chosen) {
    console.log(
      JSON.stringify({
        agent: "real_wallet",
        action: "skipped_no_holder",
        reason: `no candidate holds >= ${fmt(amount)} of both NO(A) and YES(B) with a known controlling EOA at this fork block`,
      })
    );
    return;
  }

  const spreadToken = await c.readContract({ address: D.polyStripVault, abi: VAULT_ABI, functionName: "getSpreadToken", args: [edgeId] });
  const snapshot = async (w: Address) => {
    const [n, y, u, p] = await Promise.all([
      bal1155(w, noA),
      bal1155(w, yesB),
      c.readContract({ address: D.usdcE, abi: ERC20_ABI, functionName: "balanceOf", args: [w] }),
      c.readContract({ address: spreadToken, abi: ERC20_ABI, functionName: "balanceOf", args: [w] }),
    ]);
    return { noA: n, yesB: y, usdcE: u, pSpread: p };
  };
  const before = await snapshot(chosen.wallet);
  const [previewAdv] = await c.readContract({ address: D.polyStripVault, abi: VAULT_ABI, functionName: "previewStrip", args: [edgeId, amount] });

  // ---- impersonate the controlling EOA on the fork (gas POL only if it has none)
  await c.request({ method: "anvil_impersonateAccount" as any, params: [chosen.owner] as any });
  const pol = await c.getBalance({ address: chosen.owner });
  if (pol === 0n) await c.request({ method: "anvil_setBalance" as any, params: [chosen.owner, "0x8AC7230489E80000"] as any });

  const approveData = encodeFunctionData({ abi: CTF_ABI, functionName: "setApprovalForAll", args: [D.polyStripVault, true] });
  const stripData = encodeFunctionData({ abi: VAULT_ABI, functionName: "strip", args: [edgeId, amount, previewAdv] });
  const send = async (to: Address, data: Hex) => {
    const hash = (await c.request({ method: "eth_sendTransaction" as any, params: [{ from: chosen!.owner, to, data }] as any })) as Hex;
    const r = await c.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`tx ${hash} reverted`);
    return hash;
  };

  const txs: Hex[] = [];
  if (chosen.kind === "proxy") {
    const data = encodeFunctionData({
      abi: PROXY_FACTORY_ABI,
      functionName: "proxy",
      args: [[
        { typeCode: 1, to: D.ctf, value: 0n, data: approveData },
        { typeCode: 1, to: D.polyStripVault, value: 0n, data: stripData },
      ]],
    });
    txs.push(await send(PROXY_FACTORY, data));
  } else {
    // Approved-hash signature: r = owner, s = 0, v = 1 (valid because msg.sender == owner).
    const sig = concat([pad(chosen.owner, { size: 32 }), pad("0x", { size: 32 }), "0x01"]);
    const zero = "0x0000000000000000000000000000000000000000" as Address;
    for (const [to, data] of [[D.ctf, approveData], [D.polyStripVault, stripData]] as Array<[Address, Hex]>) {
      txs.push(await send(chosen.wallet, encodeFunctionData({ abi: SAFE_ABI, functionName: "execTransaction", args: [to, 0n, data, 0, 0n, 0n, 0n, zero, zero, sig] })));
    }
  }
  await c.request({ method: "anvil_stopImpersonatingAccount" as any, params: [chosen.owner] as any });

  const after = await snapshot(chosen.wallet);
  console.log(
    JSON.stringify({
      agent: "real_wallet",
      action: "strip",
      walletType: chosen.kind === "proxy" ? "Polymarket Proxy Wallet (ProxyWalletFactory.proxy)" : "Gnosis Safe 1-of-1 (execTransaction)",
      wallet: chosen.wallet,
      ownerEoa: chosen.owner,
      edgeId,
      amount: amount.toString(),
      before: { noA: fmt(before.noA), yesB: fmt(before.yesB), usdcE: fmt(before.usdcE), pSpread: fmt(before.pSpread) },
      after: { noA: fmt(after.noA), yesB: fmt(after.yesB), usdcE: fmt(after.usdcE), pSpread: fmt(after.pSpread) },
      advanceUsdc: (after.usdcE - before.usdcE).toString(),
      pSpreadReceived: (after.pSpread - before.pSpread).toString(),
      txs,
    })
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
