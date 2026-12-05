'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { fx } from '@/lib/fixtures';
import { useSearchParams } from 'next/navigation';
import { ONE, hundredDollarCompare, netCost, pairCost, payoutMultiple, previewStrip } from '@shared/math';
import { cn } from '@/lib/cn';
import { price, ratio } from '@/lib/format';
import { useP } from '@/hooks/useProtocol';
import { HudCard } from '@/components/hud';
import { WhyStrip } from '@/components/strip/WhyStrip';
import { StepTitle } from '@/components/strip/StepTitle';
import { PreviewStep } from '@/components/strip/PreviewStep';
import { UnwindSection } from '@/components/strip/UnwindCard';
import { SettlementSection } from '@/components/strip/SettlementCard';
import { V4ExitCard } from '@/components/strip/V4ExitCard';
import { ResolutionStatus } from '@/components/strip/ResolutionStatus';

/** Snapshot CLOB bids for a pair (mainnet fixture only; the fork has none). */
function bidsFor(pairId: string): { bidYesB: bigint; bidNoA: bigint } | undefined {
  const p = fx.pairs.find((x) => x.id === pairId);
  return p?.bidYesB !== undefined && p.bidNoA !== undefined ? { bidYesB: BigInt(p.bidYesB), bidNoA: BigInt(p.bidNoA) } : undefined;
}

function Strip() {
  const search = useSearchParams();
  const { data: params } = useP(['params'], (p) => p.params());
  const { data: quotes = [] } = useP(['quotes'], (p) => p.getQuotes());
  const { data: edges = [] } = useP(['edges'], (p) => p.listEdges());
  const { data: bal } = useP(['balances'], (p) => p.getBalances());
  const [pairId, setPairId] = useState<string | null>(search.get('pair'));

  // Default to the Stress Test pair so both screens tell the same story.
  const quote = quotes.find((q) => q.pairId === (pairId ?? fx.stress.pairId)) ?? quotes[0];
  // Latest edge for this pair that has been (or can be) stripped.
  const edge = edges.find((e) => e.pairId === quote?.pairId && (e.state === 'ACTIVE' || e.state === 'SETTLED'));

  const ladder = useMemo(() => {
    if (!params) return [];
    return quotes.map((q) => {
      const a = previewStrip(ONE, q.tMax, params.now, params.rAnnualBps, params.feeBps).advance;
      const c = pairCost(q.askYesB, q.askNoA);
      const live = edges.some((e) => e.pairId === q.pairId && e.state === 'ACTIVE');
      return { q, a, c, eff: payoutMultiple(c, a), live };
    });
  }, [quotes, params, edges]);
  const sel = ladder.find((l) => l.q.pairId === quote?.pairId);

  const spread = edge && bal ? (bal.pSpread[edge.id] ?? 0n) : 0n;
  // Step 3 unlocks after YOU strip in this session (pre-warmed balances don't count), and stays unlocked after an exit.
  const [strippedHere, setStrippedHere] = useState<Record<string, true>>({});
  useEffect(() => {
    try {
      setStrippedHere(JSON.parse(sessionStorage.getItem('polystrip.strip.done') ?? '{}'));
    } catch {
      /* ignore */
    }
  }, []);
  const markStripped = (id: string) =>
    setStrippedHere((s) => {
      const next = { ...s, [id]: true as const };
      try {
        sessionStorage.setItem('polystrip.strip.done', JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  const stripped = !!edge && (!!strippedHere[edge.id] || edge.state === 'SETTLED');

  return (
    <div className="flex flex-col gap-6">
      {sel && <WhyStrip label={sel.q.label} cost={sel.c} atRisk={netCost(sel.c, sel.a)} compare={hundredDollarCompare(100n * ONE, sel.q.askYesB, sel.q.askNoA, sel.a)} />}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)_minmax(0,1.1fr)]">
        <HudCard title={<StepTitle n={1} title="Pick a pair" state={edge ? 'done' : 'current'} />} bodyClassName="p-0">
          <ul>
            {ladder.map((l) => {
              const on = l.q.pairId === quote?.pairId;
              return (
                <li key={l.q.pairId}>
                  <button
                    aria-pressed={on}
                    disabled={!l.live && !on}
                    onClick={() => setPairId(l.q.pairId)}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 border-b border-dashed border-edge px-5 py-3.5 text-left transition-colors duration-150 disabled:opacity-50',
                      on ? 'bg-panel shadow-[inset_3px_0_0_0_var(--color-cyan)]' : 'hover:bg-panel',
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-medium text-ink">{l.q.label}</span>
                      <span className="num text-[14px] text-dim">{price(l.c)} per pair{l.live ? '' : ' · not active'}</span>
                    </span>
                    <span className="num text-[16px] font-medium text-emerald">{ratio(l.eff)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </HudCard>

        <PreviewStep key={edge?.id ?? 'none'} edge={edge} quote={quote} bal={bal} state={!edge ? 'locked' : stripped ? 'done' : 'current'} onStripped={() => edge && markStripped(edge.id)} />

        <HudCard title={<StepTitle n={3} title="Exit or settle" state={stripped ? 'current' : 'locked'} />} disabled={!stripped}>
          {!stripped && <p className="mb-3 text-[16px] text-dim">Unlocks after you strip.</p>}
          {edge && sel && params && (
            <div className="flex flex-col gap-5">
              <UnwindSection edgeId={edge.id} spread={spread} cost={sel.c} solverFeeBps={params.solverFeeBps} bids={bidsFor(sel.q.pairId)} />
              <div className="border-t border-dashed border-edge pt-5">
                <SettlementSection edgeId={edge.id} spread={spread} />
              </div>
            </div>
          )}
        </HudCard>
      </div>

      {edge && <ResolutionStatus edgeId={edge.id} />}

      {fx.snapshot && <p className="num text-[14px] text-dim">Pair prices: {fx.snapshotLabel ?? 'snapshot fixture'}. Advances, payouts and resolution are onchain reads.</p>}

      <V4ExitCard />
    </div>
  );
}

export default function StripPage() {
  return (
    <Suspense fallback={null}>
      <Strip />
    </Suspense>
  );
}
