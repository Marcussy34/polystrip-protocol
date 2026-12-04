'use client';

import { useMemo, useState } from 'react';
import { ONE, efficiency, pairCost, previewStrip } from '@shared/math';
import { cn } from '@/lib/cn';
import { useChainNow, useP } from '@/hooks/useProtocol';
import type { Edge } from '@/lib/protocol';
import { HudCard } from '@/components/hud';
import { PairCard, type PairMetrics } from '@/components/markets/PairCard';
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

  // Per-pair price + efficiency through math.ts (fixture quotes, chain clock).
  const metrics = useMemo(() => {
    const m: Record<string, PairMetrics> = {};
    if (!params) return m;
    for (const q of quotes) {
      const c = pairCost(q.askYesB, q.askNoA);
      const a = previewStrip(ONE, q.tMax, params.now, params.rAnnualBps, params.feeBps).advance;
      m[q.pairId] = { pairPrice: c, efficiency: efficiency(c, a) };
    }
    return m;
  }, [quotes, params]);

  const shown = edges.filter(FILTERS[filter]);
  const count = (f: Filter) => edges.filter(FILTERS[f]).length;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-[24px] font-bold leading-tight">Markets</h1>
            <p className="text-[13px] text-dim">Pairs where one outcome implies another. Pick one to audit its rules or strip it.</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(FILTERS) as Filter[]).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={cn(
                  'rounded-full border px-3 py-1 text-[12px] transition-colors duration-150',
                  filter === f ? 'border-cyan/60 bg-cyan/10 text-ink' : 'border-white/10 text-dim hover:text-ink',
                )}
              >
                {f} <span className="num text-dim">{count(f)}</span>
              </button>
            ))}
          </div>
        </div>
        <HudCard primary bodyClassName="p-3">
          {shown.length === 0 ? (
            <p className="p-4 text-[13px] text-dim">No pairs match this filter.</p>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {shown.map((e) => (
                <PairCard key={e.id} edge={e} now={now} metrics={metrics[e.quotePairId]} />
              ))}
            </div>
          )}
        </HudCard>
      </div>
      <AgentFeed className="flex flex-col lg:sticky lg:top-[76px] lg:h-[calc(100vh-110px)]" />
    </div>
  );
}
