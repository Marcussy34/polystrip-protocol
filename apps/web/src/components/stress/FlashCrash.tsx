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
        <h2 className="text-[16px] font-semibold">A · The price drops {fx.stress.crashPct}% in one block</h2>
        <NeonButton accent="crimson" busy={crash.isPending} disabled={crashed || crash.blocked} onClick={() => { setBefore(now); crash.run(fx.stress.crashPct); }}>
          Crash the price {fx.stress.crashPct}%
        </NeonButton>
      </div>
      <ErrorLine error={crash.error} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <HudCard title={`A ${L.leverage}× price-based loan`} meta="model · MockLendingVault" right={lending?.isLiquidated ? <Stamp label="Liquidated" accent="crimson" size="sm" /> : undefined}>
          <div className="flex items-baseline justify-between gap-4">
            <div>
              <div className="text-[12px] text-dim">Loan-to-value · liquidates at {(L.liqLtvBps / 100).toFixed(0)}%</div>
              <Ticker value={lending ? Number(lending.ltvBps) / 100 : 0} format={(n) => `${n.toFixed(1)}%`} flash="crimson" className={`text-[34px] font-bold ${lending?.isLiquidated ? 'text-crimson' : 'text-ink'}`} />
            </div>
            <div className="text-right text-[12px] text-dim">
              Collateral
              <div className="num text-[15px] text-ink">{lending ? usd(lending.collateralValue) : '—'}</div>
            </div>
          </div>
          <div className="mt-2 h-[130px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={crashed ? series : series.slice(0, 1)} margin={{ top: 6, right: 8, bottom: 0, left: -20 }}>
                <CartesianGrid stroke="rgba(157,180,200,0.08)" />
                <XAxis dataKey="drop" type="number" domain={[0, fx.stress.crashPct]} tickFormatter={(v) => `−${v}%`} stroke="#9db4c8" fontSize={11} />
                <YAxis stroke="#9db4c8" fontSize={11} domain={[0, 100]} />
                <ReferenceLine y={L.liqLtvBps / 100} stroke="#ff2e63" strokeDasharray="4 3" />
                <Line type="monotone" dataKey="price" stroke="#00f0ff" dot={false} strokeWidth={2} />
                <Line type="monotone" dataKey="ltv" stroke="#ffb800" dot={false} strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-1 flex gap-4 text-[11px] text-dim">
            <span className="text-cyan">— price</span>
            <span className="text-amber">— loan-to-value</span>
            <span className="text-crimson">-- liquidation line</span>
          </div>
        </HudCard>

        <HudCard primary accent="emerald" title={`Your stripped spread · ${effLabel} efficiency`} right={crashed ? <Stamp label="Survived" accent="emerald" size="sm" /> : undefined}>
          <div className="text-[12px] text-dim">Liquidation price</div>
          <div className="num text-[34px] font-bold text-emerald">None</div>
          <div className="mt-2">
            <SourceRow label="Spread before the crash" value={<span className="num">{before === null ? '—' : pairs(before)}</span>} source="onchain" />
            <SourceRow label="Spread after the crash" value={<span className="num">{crashed ? pairs(now) : '—'}</span>} source="onchain" />
            <SourceRow label="Change" value={<span className={`num ${crashed && before === now ? 'text-emerald' : ''}`}>{crashed && before !== null ? (before === now ? 'Unchanged' : pairs(now - before)) : '—'}</span>} source="onchain" strong />
          </div>
          <p className="mt-3 text-[13px] text-dim">The $1.00 floor was sold up front, so there is no debt against the spread and nothing a price move can force-sell.</p>
        </HudCard>
      </div>
    </div>
  );
}
