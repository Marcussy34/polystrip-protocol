'use client';

import type { Hex } from 'viem';
import { cn } from '@/lib/cn';
import type { Edge } from '@/lib/protocol';
import { HudCard, StatusChip } from '@/components/hud';
import { chipFor } from '@/components/markets/PairCard';

/** Keeps protocol order (newest first) so a pair never jumps when its state changes. */
export function EdgeQueue({ edges, selected, onSelect, now, onClean, cleanBusy, cleanDisabled = false }: {
  edges: Edge[]; selected?: Hex; onSelect: (id: Hex) => void; now: number; onClean: () => void; cleanBusy: boolean; cleanDisabled?: boolean;
}) {
  return (
    <HudCard
      title="Pairs"
      className="self-start"
      bodyClassName="p-0"
      right={
        <button onClick={onClean} disabled={cleanBusy || cleanDisabled} title={cleanDisabled ? 'Mainnet: the Discovery agent CLI proposes pairs' : undefined} className="h-10 rounded-md border border-ink bg-raised px-3.5 text-[14px] font-medium text-ink hover:bg-panel disabled:text-dim">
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
                aria-pressed={on}
                className={cn('flex w-full flex-col gap-1.5 border-b border-dashed border-edge px-5 py-3.5 text-left transition-colors duration-150', on ? 'bg-panel shadow-[inset_3px_0_0_0_var(--color-cyan)]' : 'hover:bg-panel')}
              >
                <StatusChip label={chip.label} accent={chip.accent} pulse={chip.pulse} />
                <span className="text-[15px] font-medium leading-snug text-ink">{e.plain}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </HudCard>
  );
}
