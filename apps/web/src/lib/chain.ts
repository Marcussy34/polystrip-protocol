import { createPublicClient, createWalletClient, defineChain, http, type Hex, type Transport } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';
import { createConfig, injected } from 'wagmi';

/**
 * Chain selection (build time): NEXT_PUBLIC_CHAIN_ID=137 -> live Polygon Mainnet, otherwise the
 * local Anvil fork on 31337. next.config.ts validates the value and picks the matching deployments file.
 */
export const FORK_CHAIN_ID = 31337;
export const MAINNET_CHAIN_ID = 137;
export const CHAIN_ID = process.env.NEXT_PUBLIC_CHAIN_ID === '137' ? MAINNET_CHAIN_ID : FORK_CHAIN_ID;
export const IS_MAINNET = CHAIN_ID === MAINNET_CHAIN_ID;
export const MOCK_MODE = process.env.NEXT_PUBLIC_MOCK_MODE !== 'false';
/** 31337 + NEXT_PUBLIC_MARKET_SET=live: live Dec 5/6/7 markets on a fork of the latest Polygon block. */
export { IS_LIVE_MARKETS } from './marketSet';
/**
 * Browser-visible RPC. On 137 it is REQUIRED (no fallback to viem's public Polygon RPC, whose range and
 * rate limits break chunked eth_getLogs); next.config.ts fails the build when it is missing. Use a
 * public / rate-limited key here, never a private one: NEXT_PUBLIC_* is inlined into the bundle.
 */
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL ?? (IS_MAINNET ? '' : 'http://127.0.0.1:8545');
if (IS_MAINNET && !RPC_URL) throw new Error('NEXT_PUBLIC_RPC_URL is required when NEXT_PUBLIC_CHAIN_ID=137');

/** Human label used by the banner, nav chip and wrong-network messages. */
export const CHAIN_LABEL = IS_MAINNET ? 'Polygon Mainnet (137)' : 'Polygon Fork (Local)';

export const polygonFork = defineChain({
  id: FORK_CHAIN_ID,
  name: 'Polygon Fork (Local)',
  nativeCurrency: { name: 'POL', symbol: 'POL', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  testnet: true,
});

export const polygonMainnet = defineChain({ ...polygon, rpcUrls: { default: { http: [RPC_URL] } } });

/** The selected chain: viem `polygon` (137) or the local fork (31337). */
export const chain = IS_MAINNET ? polygonMainnet : polygonFork;

export const wagmiConfig = createConfig({
  chains: [chain],
  connectors: [injected()],
  transports: { [chain.id]: http(RPC_URL) } as Record<typeof chain.id, Transport>,
  ssr: true,
});

export const publicClient = createPublicClient({ chain, transport: http(RPC_URL, { timeout: 60_000, retryCount: 3 }) });

const POLYGONSCAN = 'https://polygonscan.com';

/** PolygonScan link for a tx hash on 137; null on the fork or for mock hashes. */
export function explorerTx(hash: string | undefined | null): string | null {
  if (!IS_MAINNET || !hash || !/^0x[0-9a-fA-F]{64}$/.test(hash)) return null;
  return `${POLYGONSCAN}/tx/${hash}`;
}

/** PolygonScan link for an address on 137; null on the fork. */
export function explorerAddress(addr: string | undefined | null): string | null {
  if (!IS_MAINNET || !addr || !/^0x[0-9a-fA-F]{40}$/.test(addr)) return null;
  return `${POLYGONSCAN}/address/${addr}`;
}

/**
 * The only key allowed in the browser: an Anvil account, meaningless off chain 31337.
 * On chain 137 it is never read (next.config.ts also aborts the build if it is set), and the
 * module throws if it somehow is.
 */
if (IS_MAINNET && process.env.NEXT_PUBLIC_DEMO_TRADER_KEY) {
  throw new Error('NEXT_PUBLIC_DEMO_TRADER_KEY must not be set on Polygon Mainnet (137). Trader actions sign with the connected wallet.');
}

export const demoTrader = (() => {
  if (IS_MAINNET) return null;
  const key = process.env.NEXT_PUBLIC_DEMO_TRADER_KEY as Hex | undefined;
  return key ? privateKeyToAccount(key) : null;
})();

export const traderWallet = demoTrader
  ? createWalletClient({ account: demoTrader, chain: polygonFork, transport: http(RPC_URL) })
  : null;
