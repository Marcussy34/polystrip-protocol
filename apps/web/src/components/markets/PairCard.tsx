'use client';

import { useRouter } from 'next/navigation';
import { clock, price, ratio } from '@/lib/format';
import type { Edge } from '@/lib/protocol';
import { StatusChip, stateAccent, type Accent } from '@/components/hud';

export interface PairMetrics {
  pairPrice: bigint; // per pair, 6-dp
  atRisk: bigint; // c − a, 6-dp
  multiple: number; // $1.00 payout ÷ at risk
}

export function chipFor(e: Edge, now: number): { label: string; accent: Accent; pulse: boolean } {
  if (e.state === 'PROPOSED') return { label: `Warming · ${clock(e.warmupEnd - now)}`, accent: 'amber', pulse: true };
  if (e.state === 'CHALLENGED' || e.state === 'REJECTED') return { label: 'Caught by Hunter', accent: 'crimson', pulse: false };
  return { label: e.state, accent: stateAccent[e.state], pulse: e.state === 'ACTIVE' };
}

export const hrefFor = (e: Edge) => (e.state === 'ACTIVE' || e.state === 'SETTLED' ? `/strip?pair=${e.pairId}` : `/audit?edge=${e.id}`);

/** One ledger row in the Markets table. Whole row navigates; the pair name is the real link for keyboard users. */
export function PairRow({ edge, now, metrics }: { edge: Edge; now: number; metrics?: PairMetrics }) {
  const router = useRouter();
  const chip = chipFor(edge, now);
  const dead = edge.state === 'REJECTED' || edge.state === 'CHALLENGED';
  const href = hrefFor(edge);
  return (
    <tr onClick={() => router.push(href)} className="h-14 cursor-pointer border-t border-dashed border-edge transition-colors duration-150 hover:bg-panel">
      <td className="px-5 py-2">
        <a href={href} onClick={(e) => e.stopPropagation()} className="text-[15px] font-medium text-ink no-underline">
          {edge.plain}
        </a>
        <div className="num text-[14px] text-dim">{edge.asset}</div>
      </td>
      <td className="num px-3 text-right text-[15px]">{metrics ? price(metrics.pairPrice) : '--'}</td>
      <td className="num px-3 text-right text-[15px]">{dead || !metrics ? '--' : price(metrics.atRisk)}</td>
      <td className="num px-3 text-right text-[15px] font-medium text-emerald">{dead || !metrics ? '--' : ratio(metrics.multiple)}</td>
      <td className="px-5">
        <StatusChip label={chip.label} accent={chip.accent} />
      </td>
    </tr>
  );
}
