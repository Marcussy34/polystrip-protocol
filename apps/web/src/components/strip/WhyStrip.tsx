import { price, ratio, toNum } from '@/lib/format';

/** $100 comparisons read in whole dollars, rounded (100 / $0.55 = $181.82 → $182). */
const dollars = (v: bigint) => `$${Math.round(toNum(v)).toLocaleString('en-US')}`;

/** Lead band on Strip. All values come from math.ts. */
export function WhyStrip({ label, cost, atRisk, compare }: { label: string; cost: bigint; atRisk: bigint; compare: { singleLeg: bigint; spread: bigint; bestLeg: string } }) {
  const lead = toNum(compare.spread) / toNum(compare.singleLeg);
  return (
    <section className="relative flex flex-wrap items-stretch gap-x-8 gap-y-4 overflow-hidden rounded-[10px] border border-ink bg-raised p-6 pt-7">
      <div aria-hidden className="split-rule absolute inset-x-0 top-0 h-1.5" />
      <div className="flex min-w-[min(100%,440px)] flex-1 flex-col justify-center gap-2">
        <p className="num text-[14px] text-dim">Why strip · {label}</p>
        <h1 className="font-[family-name:var(--font-hero)] text-[40px] font-normal leading-[1.05] tracking-[-0.8px] [text-wrap:balance]">
          Pay <span className="[font-variant-numeric:lining-nums_tabular-nums]">{price(cost)}</span> per pair, risk only <span className="[font-variant-numeric:lining-nums_tabular-nums]">{price(atRisk)}</span>
        </h1>
        <p className="max-w-[60ch] text-[16px] text-dim">The guaranteed $1.00 per pair is sold to the vault up front. You keep the upside, with no liquidation price.</p>
      </div>
      <div className="grid min-w-[min(100%,440px)] flex-1 grid-cols-2 gap-3">
        <div className="flex flex-col justify-between gap-2.5 rounded-md border border-edge p-4">
          <span className="text-[15px] text-dim">$100 in the best single leg, {compare.bestLeg}, pays</span>
          <span className="num text-[44px] leading-none">{dollars(compare.singleLeg)}</span>
        </div>
        <div className="flex flex-col justify-between gap-2.5 rounded-md bg-ink p-4 text-raised">
          <span className="text-[15px] text-ground">$100 stripped pays</span>
          <span className="num text-[44px] font-medium leading-none text-mint">{dollars(compare.spread)}</span>
          <span className="num text-[14px] text-ground">{ratio(lead)} more if B is YES and A is NO</span>
        </div>
      </div>
    </section>
  );
}
