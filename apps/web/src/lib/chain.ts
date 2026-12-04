import { createPublicClient, createWalletClient, defineChain, http, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { createConfig, injected } from 'wagmi';

export const FORK_CHAIN_ID = 31337;
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL ?? 'http://127.0.0.1:8545';
export const MOCK_MODE = process.env.NEXT_PUBLIC_MOCK_MODE !== 'false';

export const polygonFork = defineChain({
  id: FORK_CHAIN_ID,
  name: 'Polygon Fork (Local)',
  nativeCurrency: { name: 'POL', symbol: 'POL', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  testnet: true,
});

export const wagmiConfig = createConfig({
  chains: [polygonFork],
  connectors: [injected()],
  transports: { [polygonFork.id]: http(RPC_URL) },
  ssr: true,
});

export const publicClient = createPublicClient({ chain: polygonFork, transport: http(RPC_URL, { timeout: 60_000, retryCount: 3 }) });

/** The only key allowed in the browser: an Anvil account, meaningless off chain 31337. */
export const demoTrader = (() => {
  const key = process.env.NEXT_PUBLIC_DEMO_TRADER_KEY as Hex | undefined;
  return key ? privateKeyToAccount(key) : null;
})();

export const traderWallet = demoTrader
  ? createWalletClient({ account: demoTrader, chain: polygonFork, transport: http(RPC_URL) })
  : null;
