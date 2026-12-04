'use client';

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Witness } from '@/lib/protocol';
import { CopyHex, HudCard } from '@/components/hud';

/** Collapsed by default; the payoff above it carries the story. */
export function WitnessPanel({ witness }: { witness?: Witness }) {
  const [open, setOpen] = useState(false);
  return (
    <HudCard
      title="Hunter's evidence"
      meta="polystrip.witness.v1"
      bodyClassName={open ? 'p-4' : 'p-0'}
      right={
        witness && (
          <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-1 text-[12px] text-dim hover:text-ink">
            <ChevronRight className={`size-3.5 transition-transform duration-150 ${open ? 'rotate-90' : ''}`} /> {open ? 'Hide' : 'Show'}
          </button>
        )
      }
    >
      {!witness && <p className="px-4 py-3 text-[13px] text-dim">No evidence yet. The Hunter publishes a counterexample when it challenges a pair.</p>}
      {witness && open && (
        <div className="flex flex-col gap-3">
          <p className="text-[13px] text-ink">
            <span className="text-dim">Counterexample: </span>
            {witness.counterexample.world}. Then A resolves <b className="text-emerald">{witness.counterexample.A}</b> and B resolves{' '}
            <b className="text-crimson">{witness.counterexample.B}</b>, so A does not imply B.
          </p>
          <div className="flex items-center gap-2 text-[12px] text-dim">
            Evidence hash <CopyHex value={witness.witnessHash} />
          </div>
          <pre className="num max-h-[240px] overflow-auto border border-white/[0.08] bg-black/60 p-3 text-[11px] leading-[1.6] text-cyan">
            {JSON.stringify({ ...witness, witnessHash: undefined }, null, 2)}
          </pre>
        </div>
      )}
    </HudCard>
  );
}
