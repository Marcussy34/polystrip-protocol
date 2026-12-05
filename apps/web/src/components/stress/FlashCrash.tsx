'use client';

import { useMemo, useState } from 'react';
import type { Hex } from 'viem';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import fx from '@shared/fixtures/fork-quotes.json';
import { ONE, lendingModel } from '@shared/math';
import { pairs, usd } from '@/lib/format';
import { useAction, useP } from '@/hooks/useProtocol';
import { ErrorLine, HudCard, NeonButton, SourceRow, Stamp, Ticker } from '@/components/hud';

const L = fx.stress.lender;

export function FlashCrash({ edgeId, effLabel }: { edgeId: Hex; effLabel: string }) {
  const { data: lending } = useP(['lending'], (p) => p.getLending());
  const { data: bal } = useP(['balances'], (p) => p.getBalances());
  const [before, setBefore] = useState<bigint | null>(null);
  const crash = useAction((p, pct: number) => p.demo.crash(pct));
  const now = bal?.pSpread[edgeId] ?? 0n;
  const crashed = !!lending && lending.collateralValue < BigInt(L.collateralUsd) * ONE;

  const series = useMemo(
    () =>
      Array.from({ length: fx.stress.crashPct / 5 + 1 }, (_, i) => {
        const drop = i * 5;
        const m = lendingModel(BigInt(L.collateralUsd) * ONE, BigInt(L.leverage), BigInt(drop * 100), BigInt(L.liqLtvBps));
        return { drop, price: 100 - drop, ltv: Math.min(100, Number(m.ltvBps) / 100) };
      }),
    [],
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[20px] font-semibold">A · The price drops {fx.stress.crashPct}% in one block</h2>
        <NeonButton variant="ghost" busy={crash.isPending} disabled={crashed || crash.blocked} onClick={() => { setBefore(now); crash.run(fx.stress.crashPct); }}>
          Trigger {fx.stress.crashPct}% flash crash
        </NeonButton>
      </div>
      <ErrorLine error={crash.error} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <HudCard title={`Price loan · ${L.leverage}× MockLendingVault`} right={lending?.isLiquidated ? <Stamp label="Liquidated" accent="crimson" size="sm" /> : undefined}>
          <div className="flex items-baseline justify-between gap-4">
            <div>
              <div className="text-[15px] text-dim">Loan-to-value · liquidates at {(L.liqLtvBps / 100).toFixed(0)}%</div>
              <Ticker value={lending ? Number(lending.ltvBps) / 100 : 0} format={(n) => `${n.toFixed(1)}%`} flash="crimson" className={`text-[32px] ${lending?.isLiquidated ? 'text-crimson' : 'text-ink'}`} />
            </div>
            <div className="text-right text-[15px] text-dim">
              Collateral
              <div className="num text-[15px] text-ink">{lending ? usd(lending.collateralValue) : '--'}</div>
            </div>
          </div>
          <div className="mt-3 h-[160px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={crashed ? series : series.slice(0, 1)} margin={{ top: 6, right: 8, bottom: 0, left: -20 }}>
                <CartesianGrid stroke="rgba(11,31,26,0.08)" vertical={false} />
                <XAxis dataKey="drop" type="number" domain={[0, fx.stress.crashPct]} tickFormatter={(v) => `−${v}%`} stroke="#55524c" fontSize={14} fontFamily="var(--font-mono)" />
                <YAxis stroke="#55524c" fontSize={14} fontFamily="var(--font-mono)" domain={[0, 100]} />
                <ReferenceLine y={L.liqLtvBps / 100} stroke="#b8281a" strokeWidth={1.5} strokeDasharray="5 4" />
                <Line type="monotone" dataKey="price" stroke="#0b1f1a" dot={false} strokeWidth={2.5} isAnimationActive={false} />
                <Line type="monotone" dataKey="ltv" stroke="#e07a2f" dot={false} strokeWidth={2.5} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="num mt-2 flex flex-wrap gap-4 text-[14px] text-dim">
            <span className="text-ink">— price</span>
            <span className="text-junior-ink">— loan-to-value</span>
            <span className="text-crimson">-- liquidation line</span>
          </div>
        </HudCard>

        <HudCard primary accent="emerald" title={`pSpread · stripped · ${effLabel}`} right={crashed ? <Stamp label="Still held" accent="emerald" size="sm" /> : undefined}>
          <div className="text-[15px] text-dim">Liquidation price</div>
          <div className="num text-[32px] text-emerald">None</div>
          <div className="mt-2">
            <SourceRow label="Spread before the crash" value={<span className="num">{before === null ? '--' : pairs(before)}</span>} source="onchain" />
            <SourceRow label="Spread after the crash" value={<span className="num">{crashed ? pairs(now) : '--'}</span>} source="onchain" />
            <SourceRow label="Change" value={<span className={`num ${crashed && before === now ? 'text-emerald' : ''}`}>{crashed && before !== null ? (before === now ? 'Unchanged' : pairs(now - before)) : '--'}</span>} source="onchain" strong />
          </div>
          <p className="mt-3 text-[15px] leading-relaxed text-dim">The $1.00 floor was sold up front, so there is no debt against the spread and nothing a price move can force-sell.</p>
        </HudCard>
      </div>
    </div>
  );
}
