import { price, ratio, toNum, usdN } from '@/lib/format';
import { HudCard } from '@/components/hud';

/** Primary card on Strip. All values come from math.ts. */
export function WhyStrip({ label, cost, atRisk, compare }: { label: string; cost: bigint; atRisk: bigint; compare: { singleLeg: bigint; spread: bigint; bestLeg: string } }) {
  const lead = toNum(compare.spread) / toNum(compare.singleLeg);
  return (
    <HudCard primary bodyClassName="py-4">
      <div className="grid grid-cols-1 items-center gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div>
          <div className="text-[12px] font-medium text-cyan">Why strip · {label}</div>
          <h1 className="mt-1 text-[24px] font-bold leading-tight">
            Pay <span className="num">{price(cost)}</span> per pair, risk only <span className="num text-cyan">{price(atRisk)}</span>
          </h1>
          <p className="mt-1 max-w-[60ch] text-[13px] text-dim">The guaranteed $1.00 per pair is sold to the vault up front. You keep the upside, with no liquidation price.</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="border border-white/[0.08] bg-black/30 p-3">
            <div className="text-[11px] text-dim">$100 in the best single leg ({compare.bestLeg}) pays</div>
            <div className="num mt-1 text-[24px] font-bold">{usdN(Math.floor(toNum(compare.singleLeg)))}</div>
          </div>
          <div className="border border-cyan/40 bg-cyan/[0.05] p-3">
            <div className="text-[11px] text-cyan">$100 in a stripped spread pays</div>
            <div className="num mt-1 text-[24px] font-bold text-cyan">{usdN(Math.floor(toNum(compare.spread)))}</div>
            <div className="text-[11px] text-dim">{ratio(lead)} more if B is YES and A is NO</div>
          </div>
        </div>
      </div>
    </HudCard>
  );
}
