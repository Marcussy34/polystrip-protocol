import {
  createPublicClient,
  createWalletClient,
  http,
  hexToString,
  type Address,
  type Chain,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { UMA_CTF_ADAPTER_ABI } from "@polystrip/shared";

export const FORK_RPC_URL = process.env.FORK_RPC_URL ?? "http://127.0.0.1:8545";
export const FORK_CHAIN_ID = Number(process.env.FORK_CHAIN_ID ?? 31337);

export const polygonForkChain: Chain = {
  id: FORK_CHAIN_ID,
  name: "Polygon Fork (Local)",
  nativeCurrency: { name: "POL", symbol: "POL", decimals: 18 },
  rpcUrls: { default: { http: [FORK_RPC_URL] } },
};

function forkTransport() {
  return http(FORK_RPC_URL, { timeout: 60_000, retryCount: 3 });
}

export function makePublicClient() {
  return createPublicClient({
    chain: polygonForkChain,
    transport: forkTransport(),
  });
}

export function makeWalletClient(privateKey: Hex) {
  const account = privateKeyToAccount(privateKey);
  return {
    account,
    wallet: createWalletClient({
      account,
      chain: polygonForkChain,
      transport: forkTransport(),
    }),
  };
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
