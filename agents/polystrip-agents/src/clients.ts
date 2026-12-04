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

export function makePublicClient() {
  return createPublicClient({
    chain: polygonForkChain,
    transport: http(FORK_RPC_URL),
  });
}

export function makeWalletClient(privateKey: Hex) {
  const account = privateKeyToAccount(privateKey);
  return {
    account,
    wallet: createWalletClient({
      account,
      chain: polygonForkChain,
      transport: http(FORK_RPC_URL),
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
