import fs from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';

/**
 * Chain selection is a build-time decision (NEXT_PUBLIC_CHAIN_ID is inlined into the client bundle):
 *   31337 (default) -> Anvil fork,          @deployments -> packages/shared/src/deployments.json
 *   137             -> live Polygon Mainnet, @deployments -> packages/shared/src/deployments.mainnet.json
 *                      (override with DEPLOYMENTS_MAINNET_PATH, e.g. for a scratch dry-run build)
 *
 * On 31337, NEXT_PUBLIC_MARKET_SET=live switches to the live-market local demo (no real funds):
 *                      @deployments -> packages/shared/src/deployments.live-fork.json (scripts/deploy-live-fork.sh)
 *
 * The alias keeps fork builds working when deployments.mainnet.json does not exist yet, and makes a
 * mainnet build fail loudly (instead of silently shipping fork addresses) when it is missing.
 */
const CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? '31337');
const IS_MAINNET = CHAIN_ID === 137;
if (CHAIN_ID !== 137 && CHAIN_ID !== 31337) {
  throw new Error(`NEXT_PUBLIC_CHAIN_ID must be 137 (Polygon Mainnet) or 31337 (Anvil fork), got ${process.env.NEXT_PUBLIC_CHAIN_ID}`);
}

const MARKET_SET = process.env.NEXT_PUBLIC_MARKET_SET ?? 'pinned';
if (MARKET_SET !== 'pinned' && MARKET_SET !== 'live') {
  throw new Error(`NEXT_PUBLIC_MARKET_SET must be 'pinned' or 'live', got ${JSON.stringify(MARKET_SET)}`);
}
const IS_LIVE_MARKETS = !IS_MAINNET && MARKET_SET === 'live';

const SHARED_SRC = path.resolve(__dirname, '../../packages/shared/src');

function liveForkDeploymentsFile(): string {
  const file = path.join(SHARED_SRC, 'deployments.live-fork.json');
  if (!fs.existsSync(file)) {
    throw new Error(`NEXT_PUBLIC_MARKET_SET=live but ${file} does not exist. Run ./scripts/live-fork-start.sh, then ./scripts/deploy-live-fork.sh.`);
  }
  const d = JSON.parse(fs.readFileSync(file, 'utf8')) as { chainId?: number };
  if (d.chainId !== 31337) throw new Error(`${file} has chainId ${d.chainId}, expected 31337 (local fork)`);
  return file;
}

function deploymentsFile(): string {
  if (IS_LIVE_MARKETS) return liveForkDeploymentsFile();
  if (!IS_MAINNET) return path.join(SHARED_SRC, 'deployments.json');
  const file = path.resolve(process.env.DEPLOYMENTS_MAINNET_PATH ?? path.join(SHARED_SRC, 'deployments.mainnet.json'));
  if (!fs.existsSync(file)) {
    throw new Error(`NEXT_PUBLIC_CHAIN_ID=137 but ${file} does not exist. Run ./scripts/deploy-mainnet.sh (or set DEPLOYMENTS_MAINNET_PATH).`);
  }
  const d = JSON.parse(fs.readFileSync(file, 'utf8')) as { chainId?: number; deployBlock?: number };
  if (d.chainId !== 137) throw new Error(`${file} has chainId ${d.chainId}, expected 137`);
  if (!d.deployBlock) throw new Error(`${file} is missing deployBlock (needed for chunked eth_getLogs)`);
  return file;
}

if (IS_MAINNET) {
  // Security rule (IMPLEMENTATION_PLAN Phase 7.4): no browser private key on chain 137, ever.
  // Fail before compilation so the key can never be inlined into a client bundle.
  // Chunked eth_getLogs needs a real provider; never fall back to the public Polygon RPC.
  // NEXT_PUBLIC_RPC_URL is browser-visible: use a public / rate-limited key, not a private one.
  if (!process.env.NEXT_PUBLIC_RPC_URL) {
    throw new Error('NEXT_PUBLIC_RPC_URL is required when NEXT_PUBLIC_CHAIN_ID=137 (browser-visible: use a rate-limited public key).');
  }
  // A mainnet build must read the chain: mock mode would show simulated balances under a "Polygon" label.
  if (process.env.NEXT_PUBLIC_MOCK_MODE !== 'false') {
    throw new Error(`NEXT_PUBLIC_MOCK_MODE must be 'false' when NEXT_PUBLIC_CHAIN_ID=137 (got ${JSON.stringify(process.env.NEXT_PUBLIC_MOCK_MODE)}).`);
  }
  if (process.env.NEXT_PUBLIC_DEMO_TRADER_KEY) {
    throw new Error('NEXT_PUBLIC_DEMO_TRADER_KEY must not be set when NEXT_PUBLIC_CHAIN_ID=137. Remove it from the environment.');
  }
}

const DEPLOYMENTS = deploymentsFile();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@polystrip/shared'],
  webpack: (config) => {
    config.resolve.extensionAlias = {
      '.js': ['.ts', '.tsx', '.js'],
    };
    config.resolve.alias = { ...(config.resolve.alias ?? {}), '@deployments$': DEPLOYMENTS };
    // The webpack filesystem cache does not see env-driven alias changes; key it on chain + file so
    // switching NEXT_PUBLIC_CHAIN_ID never reuses modules resolved for the other chain.
    if (config.cache && typeof config.cache === 'object' && config.cache.type === 'filesystem') {
      config.cache.version = `${config.cache.version ?? ''}|chain-${CHAIN_ID}|${DEPLOYMENTS}`;
    }
    return config;
  },
  experimental: {},
};

export default nextConfig;
