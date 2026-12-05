import {
  createPublicClient,
  createWalletClient,
  http,
  hexToString,
  type Address,
  type Chain,
  type Hex,
} from "viem";
import { polygon } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { UMA_CTF_ADAPTER_ABI, isLiveForkMarkets } from "@polystrip/shared";

/**
 * Dual-mode chain config (IMPLEMENTATION_PLAN Phase 7 item 3):
 *   CHAIN_ID unset / 31337 -> local Anvil fork at FORK_RPC_URL (Anvil demo keys allowed as defaults).
 *   CHAIN_ID=137           -> live Polygon Mainnet at POLYGON_RPC_URL (required), keys required from env,
 *                             Anvil default keys refused.
 */
export const FORK_RPC_URL = process.env.FORK_RPC_URL ?? "http://127.0.0.1:8545";
export const FORK_CHAIN_ID = Number(process.env.FORK_CHAIN_ID ?? 31337);
export const CHAIN_ID = Number(process.env.CHAIN_ID || FORK_CHAIN_ID);
export const IS_MAINNET = CHAIN_ID === 137;
/**
 * MARKET_SET=live on the local fork: Dec 5/6/7 live Polymarket markets on an Anvil fork of the latest
 * Polygon block (scripts/live-fork-start.sh). Still chain 31337 with Anvil keys and fork-only helpers;
 * agents read deployments.live-fork.json + mainnet fixtures and try live Polymarket quotes first
 * (snapshot fallback allowed, since no real funds are at stake).
 */
export const LIVE_MARKETS = isLiveForkMarkets(CHAIN_ID);

if (!IS_MAINNET && CHAIN_ID !== FORK_CHAIN_ID) {
  throw new Error(`Unsupported CHAIN_ID=${CHAIN_ID}. Use ${FORK_CHAIN_ID} (local fork) or 137 (Polygon Mainnet).`);
}

/** The 10 deterministic Anvil/Hardhat dev keys (test test ... junk mnemonic). Public knowledge: never fund on mainnet. */
export const ANVIL_DEFAULT_KEYS: readonly string[] = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
  "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
  "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e",
  "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356",
  "0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97",
  "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6",
];

const KEY_ENV_VARS = [
  "DEPLOYER_KEY",
  "QUOTE_SIGNER_KEY",
  "RULING_SIGNER_KEY",
  "DISCOVERY_AGENT_KEY",
  "HUNTER_AGENT_KEY",
  "SOLVER_AGENT_KEY",
  "TRADER_KEY",
] as const;

function isAnvilKey(k: string): boolean {
  const norm = (k.startsWith("0x") ? k : `0x${k}`).toLowerCase();
  return ANVIL_DEFAULT_KEYS.includes(norm);
}

if (IS_MAINNET) {
  const offending = KEY_ENV_VARS.filter((name) => {
    const v = process.env[name];
    return v !== undefined && v !== "" && isAnvilKey(v);
  });
  if (offending.length > 0) {
    throw new Error(
      `Refusing to start on Polygon Mainnet (CHAIN_ID=137): ${offending.join(", ")} ` +
        `equal public Anvil default keys. Set fresh funded mainnet keys (do not source the fork .env).`
    );
  }
}

/**
 * Returns the private key for `envName`. On the fork, falls back to the Anvil demo key.
 * On Mainnet, the env var is required and must not be an Anvil default key.
 */
export function agentKey(envName: (typeof KEY_ENV_VARS)[number], anvilDefault: Hex): Hex {
  const v = process.env[envName];
  if (!IS_MAINNET) return (v && v !== "" ? v : anvilDefault) as Hex;
  if (!v || v === "") {
    throw new Error(`${envName} is required on Polygon Mainnet (CHAIN_ID=137); no default key is used.`);
  }
  const key = (v.startsWith("0x") ? v : `0x${v}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error(`${envName} is not a 32-byte hex private key.`);
  if (isAnvilKey(key)) throw new Error(`${envName} is a public Anvil default key; refused on Polygon Mainnet.`);
  return key;
}

function resolveRpcUrl(): string {
  if (!IS_MAINNET) return FORK_RPC_URL;
  const url = process.env.POLYGON_RPC_URL;
  if (!url) throw new Error("POLYGON_RPC_URL is required when CHAIN_ID=137.");
  return url;
}

export const RPC_URL = resolveRpcUrl();

export const polygonForkChain: Chain = {
  id: FORK_CHAIN_ID,
  name: "Polygon Fork (Local)",
  nativeCurrency: { name: "POL", symbol: "POL", decimals: 18 },
  rpcUrls: { default: { http: [FORK_RPC_URL] } },
};

export const activeChain: Chain = IS_MAINNET ? polygon : polygonForkChain;
export const CHAIN_LABEL = IS_MAINNET
  ? "Polygon Mainnet (137)"
  : LIVE_MARKETS
    ? `Polygon Fork (Local, ${FORK_CHAIN_ID}, live markets)`
    : `Polygon Fork (Local, ${FORK_CHAIN_ID})`;

function makeTransport() {
  return http(RPC_URL, { timeout: 60_000, retryCount: 3 });
}

export function makePublicClient() {
  return createPublicClient({
    chain: activeChain,
    transport: makeTransport(),
  });
}

export function makeWalletClient(privateKey: Hex) {
  const account = privateKeyToAccount(privateKey);
  return {
    account,
    wallet: createWalletClient({
      account,
      chain: activeChain,
      transport: makeTransport(),
    }),
  };
}

/**
 * Verifies the RPC really serves the configured chain. On the fork, refuses an RPC that reports 137
 * (prevents Anvil-key transactions from ever reaching real Polygon). Call at the top of every agent main().
 */
export async function assertRpcChain(): Promise<number> {
  const actual = await makePublicClient().getChainId();
  if (IS_MAINNET && actual !== 137) {
    throw new Error(`CHAIN_ID=137 but POLYGON_RPC_URL reports chainId ${actual}.`);
  }
  if (!IS_MAINNET && actual === 137) {
    throw new Error(
      `Fork mode but FORK_RPC_URL reports chainId 137 (real Polygon Mainnet). Set CHAIN_ID=137 explicitly for mainnet.`
    );
  }
  if (!IS_MAINNET && actual !== FORK_CHAIN_ID) {
    throw new Error(`FORK_RPC_URL reports chainId ${actual}, expected ${FORK_CHAIN_ID}.`);
  }
  return actual;
}

export async function readOnchainAncillaryData(
  adapterAddress: Address,
  questionId: Hex
): Promise<string> {
  const client = makePublicClient();
  const q = await client.readContract({
    address: adapterAddress,
    abi: UMA_CTF_ADAPTER_ABI,
    functionName: "questions",
    args: [questionId],
  });
  return hexToString(q[11]);
}

export async function readOnchainQuestionCreator(adapterAddress: Address, questionId: Hex): Promise<Address> {
  const client = makePublicClient();
  const q = await client.readContract({
    address: adapterAddress,
    abi: UMA_CTF_ADAPTER_ABI,
    functionName: "questions",
    args: [questionId],
  });
  return q[10];
}

export async function readOnchainClarifications(
  adapterAddress: Address,
  questionId: Hex,
  creator: Address
): Promise<Array<{ timestamp: bigint; update: string }>> {
  const client = makePublicClient();
  const updates = await client.readContract({
    address: adapterAddress,
    abi: UMA_CTF_ADAPTER_ABI,
    functionName: "getUpdates",
    args: [questionId, creator],
  });
  return updates.map((u) => ({ timestamp: u.timestamp, update: hexToString(u.update) }));
}
