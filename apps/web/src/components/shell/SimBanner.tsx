import deployments from '@deployments';
import { IS_LIVE_MARKETS, IS_MAINNET, MOCK_MODE } from '@/lib/chain';

/** Persistent single line above the header (handoff §3; Phase 7.4 live banner on chain 137). */
export function SimBanner() {
  if (IS_MAINNET) {
    return (
      <div className="num relative z-20 flex h-7 items-center justify-center gap-3 overflow-hidden whitespace-nowrap bg-ink px-4 text-[13px] text-ground">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-mint" />
        <span className="truncate">Live · Polygon Mainnet (137) · real funds · real Polymarket V1 CTF, UmaCtfAdapter &amp; Uniswap v4 PoolManager · contracts verified on PolygonScan</span>
        {MOCK_MODE && <span className="shrink-0 text-[#ff8a7d]">· Mock data, not onchain</span>}
      </div>
    );
  }
  if (IS_LIVE_MARKETS) {
    const block = deployments.forkBlock ? deployments.forkBlock.toLocaleString('en-US') : '?';
    return (
      <div className="num relative z-20 flex h-7 items-center justify-center gap-3 overflow-hidden whitespace-nowrap bg-ink px-4 text-[13px] text-ground">
        <span className="truncate">Local fork of Polygon Mainnet @ block {block} (live markets) · chain 31337 · no real funds</span>
        {MOCK_MODE && <span className="shrink-0 text-[#ff8a7d]">· Mock data, not onchain</span>}
      </div>
    );
  }
  return (
    <div className="num relative z-20 flex h-7 items-center justify-center gap-3 overflow-hidden whitespace-nowrap bg-ink px-4 text-[13px] text-ground">
      <span className="truncate">Simulation · Polygon mainnet fork @ block 98,393,649 · chain 31337 · real Polymarket V1 CTF &amp; Uniswap v4 PoolManager</span>
      {MOCK_MODE && <span className="shrink-0 text-[#ff8a7d]">· Mock data, not onchain</span>}
    </div>
  );
}
