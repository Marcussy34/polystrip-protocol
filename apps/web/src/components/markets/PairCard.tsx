'use client';

import Link from 'next/link';
import { cn } from '@/lib/cn';
import { clock, price, ratio, usd } from '@/lib/format';
import type { Edge } from '@/lib/protocol';
import { CopyHex, StatusChip, stateAccent, type Accent } from '@/components/hud';

export interface PairMetrics {
  pairPrice: bigint; // per pair, 6-dp
  efficiency: number;
}

export function chipFor(e: Edge, now: number): { label: string; accent: Accent; pulse: boolean } {
  if (e.state === 'PROPOSED') return { label: `WARMING ${clock(e.warmupEnd - now)}`, accent: 'amber', pulse: true };
  return { label: e.state, accent: stateAccent[e.state], pulse: e.state === 'ACTIVE' || e.state === 'CHALLENGED' };
}

export const hrefFor = (e: Edge) => (e.state === 'ACTIVE' || e.state === 'SETTLED' ? `/strip?pair=${e.pairId}` : `/audit?edge=${e.id}`);

export function PairCard({ edge, now, metrics }: { edge: Edge; now: number; metrics?: PairMetrics }) {
  const chip = chipFor(edge, now);
  const cap = edge.maxCapacityUsdc;
  const used = cap === 0n ? 0 : Math.min(100, (Number(edge.usedCapacityUsdc) / Number(cap)) * 100);
  const dead = edge.state === 'REJECTED';
  return (
    <Link
      href={hrefFor(edge)}
      className={cn(
        'group flex flex-col gap-3 border border-white/[0.08] bg-black/30 p-4 no-underline transition-colors duration-150 hover:border-cyan/40 hover:bg-cyan/[0.03]',
        dead && 'opacity-70',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="num text-[11px] font-medium tracking-[0.12em] text-dim">{edge.asset}</span>
        <StatusChip label={chip.label} accent={chip.accent} pulse={chip.pulse} />
      </div>
      <div>
        <div className="text-[14px] font-semibold leading-snug text-ink">{edge.plain}</div>
        <div className="num mt-0.5 text-[11px] text-dim">{edge.label}</div>
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <div>
          <dt className="text-[11px] text-dim">Pair price · per pair</dt>
          <dd className="num text-[15px] text-ink">{dead ? '—' : metrics ? price(metrics.pairPrice) : '—'}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-dim">Capital efficiency</dt>
          <dd className={cn('num text-[15px] font-bold', dead ? 'text-crimson' : 'text-cyan')}>
            {dead ? 'INVALID' : metrics ? ratio(metrics.efficiency) : '—'}
          </dd>
        </div>
      </dl>
      <div>
        <div className="flex justify-between text-[11px] text-dim">
          <span>Capacity</span>
          <span className="num">
            {dead ? 'blocked · slashed' : cap === 0n ? 'opens after warmup' : `${usd(edge.usedCapacityUsdc)} of ${usd(cap)}`}
          </span>
        </div>
        <div className="mt-1 h-1.5 bg-white/[0.06]">
          <div className="h-full bg-cyan/70 transition-[width] duration-300" style={{ width: `${used}%` }} />
        </div>
      </div>
      <div className="flex items-center justify-between border-t border-white/[0.06] pt-2 text-[11px] text-dim">
        <span className="flex items-center gap-1.5">
          Proposer <CopyHex value={edge.proposer} className="text-[11px]" />
        </span>
        <span>
          Bond <span className={cn('num', dead ? 'text-crimson line-through' : 'text-ink')}>{usd(edge.bond)}</span>
        </span>
      </div>
    </Link>
  );
}
