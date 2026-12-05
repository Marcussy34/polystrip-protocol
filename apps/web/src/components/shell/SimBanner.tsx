import { MOCK_MODE } from '@/lib/chain';

/** Persistent single line above the header (handoff §3). */
export function SimBanner() {
  return (
    <div className="num relative z-20 flex h-7 items-center justify-center gap-3 overflow-hidden whitespace-nowrap bg-ink px-4 text-[13px] text-ground">
      <span className="truncate">Simulation · Polygon mainnet fork @ block 98,393,649 · chain 31337 · real Polymarket V1 CTF &amp; Uniswap v4 PoolManager</span>
      {MOCK_MODE && <span className="shrink-0 text-[#ff8a7d]">· Mock data, not onchain</span>}
    </div>
  );
}
