'use client';

import type { Hex } from 'viem';
import { cn } from '@/lib/cn';
import type { Edge } from '@/lib/protocol';
import { HudCard, StatusChip } from '@/components/hud';
import { chipFor } from '@/components/markets/PairCard';

/** Keeps protocol order (newest first) so a pair never jumps when its state changes. */
export function EdgeQueue({ edges, selected, onSelect, now, onClean, cleanBusy }: {
  edges: Edge[]; selected?: Hex; onSelect: (id: Hex) => void; now: number; onClean: () => void; cleanBusy: boolean;
}) {
  return (
    <HudCard
      title="Pairs"
      className="self-start"
      bodyClassName="p-0"
      right={
        <button onClick={onClean} disabled={cleanBusy} className="text-[12px] text-dim hover:text-emerald disabled:opacity-40">
          {cleanBusy ? 'Proposing…' : '+ Clean pair'}
        </button>
      }
    >
      <ul className="flex max-h-[calc(100vh-170px)] flex-col overflow-y-auto">
        {edges.map((e) => {
          const chip = chipFor(e, now);
          const on = e.id === selected;
          return (
            <li key={e.id}>
              <button
                onClick={() => onSelect(e.id)}
                className={cn('flex w-full flex-col gap-1.5 border-l-2 px-4 py-2.5 text-left transition-colors duration-150', on ? 'border-cyan bg-cyan/[0.06]' : 'border-transparent hover:bg-white/[0.03]')}
              >
                <StatusChip label={chip.label} accent={chip.accent} pulse={chip.pulse} />
                <span className="text-[13px] font-medium leading-snug text-ink">{e.plain}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </HudCard>
  );
}
