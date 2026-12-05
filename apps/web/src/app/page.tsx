'use client';

import { useMemo, useState } from 'react';
import { ONE, netCost, pairCost, payoutMultiple, previewStrip } from '@shared/math';
import { cn } from '@/lib/cn';
import { useChainNow, useP } from '@/hooks/useProtocol';
import type { Edge } from '@/lib/protocol';
import { HudCard } from '@/components/hud';
import { PairRow, type PairMetrics } from '@/components/markets/PairCard';
import { AgentFeed } from '@/components/markets/AgentFeed';

const FILTERS = {
  All: () => true,
  Active: (e: Edge) => e.state === 'ACTIVE',
  Warming: (e: Edge) => e.state === 'PROPOSED',
  'Caught by Hunter': (e: Edge) => e.state === 'CHALLENGED' || e.state === 'REJECTED',
} as const;
type Filter = keyof typeof FILTERS;

export default function MarketsPage() {
  const now = useChainNow();
  const { data: edges = [] } = useP(['edges'], (p) => p.listEdges());
  const { data: quotes = [] } = useP(['quotes'], (p) => p.getQuotes());
  const { data: params } = useP(['params'], (p) => p.params());
  const [filter, setFilter] = useState<Filter>('All');

  // Per-pair price, capital at risk and payout multiple through math.ts (fixture quotes, chain clock).
  const metrics = useMemo(() => {
    const m: Record<string, PairMetrics> = {};
    if (!params) return m;
    for (const q of quotes) {
      const c = pairCost(q.askYesB, q.askNoA);
      const a = previewStrip(ONE, q.tMax, params.now, params.rAnnualBps, params.feeBps).advance;
      m[q.pairId] = { pairPrice: c, atRisk: netCost(c, a), multiple: payoutMultiple(c, a) };
    }
    return m;
  }, [quotes, params]);

  const shown = edges.filter(FILTERS[filter]);
  const count = (f: Filter) => edges.filter(FILTERS[f]).length;

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div>
          <h1 className="font-[family-name:var(--font-hero)] text-[40px] font-normal leading-[1.05] tracking-[-0.8px]">Markets</h1>
          <p className="mt-2 text-[16px] text-dim">Pairs where one outcome implies another. Pick one to audit its rules or strip it.</p>
        </div>
        <div role="group" aria-label="Filter pairs" className="flex flex-wrap overflow-hidden rounded-md border border-ink">
          {(Object.keys(FILTERS) as Filter[]).map((f) => (
            <button
              key={f}
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={cn('num h-10 border-r border-edge px-3.5 text-[14px] last:border-r-0', filter === f ? 'bg-ink text-raised' : 'bg-raised text-ink hover:bg-panel')}
            >
              {f} {count(f)}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <HudCard title={`Pairs · ${edges.length}`} bodyClassName="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse">
              <thead>
                <tr className="num whitespace-nowrap bg-panel text-left text-[14px] text-dim">
                  <th className="px-5 py-3.5 font-normal">Pair</th>
                  <th className="px-3 py-3.5 text-right font-normal">Per pair</th>
                  <th className="px-3 py-3.5 text-right font-normal">At risk</th>
                  <th className="px-3 py-3.5 text-right font-normal">Multiple</th>
                  <th className="px-5 py-3.5 font-normal">Status</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((e) => (
                  <PairRow key={e.id} edge={e} now={now} metrics={metrics[e.quotePairId]} />
                ))}
              </tbody>
            </table>
          </div>
          {shown.length === 0 && <p className="px-5 py-6 text-[16px] text-dim">No pairs match this filter.</p>}
          <p className="num border-t border-dashed border-edge px-5 py-3 text-[14px] text-dim">Multiple = $1.00 payout ÷ capital at risk</p>
        </HudCard>
        <AgentFeed className="lg:sticky lg:top-[96px] lg:h-[calc(100vh-130px)]" />
      </div>
    </div>
  );
}
