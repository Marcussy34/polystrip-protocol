/**
 * Market set for the local fork (build time, inlined): NEXT_PUBLIC_MARKET_SET=live on chain 31337 runs the
 * UI against deployments.live-fork.json (scripts/deploy-live-fork.sh) and the live Dec 5/6/7 Polymarket
 * markets on an Anvil fork of the latest Polygon block. Default `pinned` = the Dec 4 fork at block 98,393,649.
 * Ignored on chain 137. Dependency-free so server route handlers can import it.
 */
export const MARKET_SET: 'pinned' | 'live' =
  process.env.NEXT_PUBLIC_CHAIN_ID !== '137' && process.env.NEXT_PUBLIC_MARKET_SET === 'live' ? 'live' : 'pinned';
export const IS_LIVE_MARKETS = MARKET_SET === 'live';
