import { MOCK_MODE } from '@/lib/chain';

/** Persistent single line, ≤ 24px (handoff §3). */
export function SimBanner() {
  return (
    <div className="num relative z-20 flex h-6 items-center justify-center gap-3 overflow-hidden whitespace-nowrap border-b border-amber/30 bg-[#140f02]/90 px-4 text-[10.5px] font-medium uppercase tracking-[0.12em] text-amber">
      <span className="truncate">Simulation · Polygon mainnet fork @ block 98,393,649 · chain 31337 · real Polymarket V1 CTF &amp; Uniswap v4 PoolManager</span>
      {MOCK_MODE && <span className="shrink-0 text-crimson">· MOCK DATA — NOT ONCHAIN</span>}
    </div>
  );
}
