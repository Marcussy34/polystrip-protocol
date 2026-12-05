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
      bodyClassName={open ? 'p-5' : 'p-0'}
      right={
        witness && (
          <button onClick={() => setOpen((o) => !o)} className="flex min-h-11 items-center gap-1 text-[14px] text-dim hover:text-ink">
            <ChevronRight className={`size-4 transition-transform duration-150 ${open ? 'rotate-90' : ''}`} /> {open ? 'Hide' : 'Show'}
          </button>
        )
      }
    >
      {!witness && <p className="px-5 py-4 text-[16px] text-dim">No evidence yet. The Hunter publishes a counterexample when it challenges a pair.</p>}
      {witness && !open && (
        <p className="flex flex-wrap items-center gap-3 px-5 py-4 text-[16px] text-ink">
          <span className="num rounded-md bg-slash-tint px-2.5 py-1 text-[14px] font-medium text-crimson">{witness.trapClass}</span>
          Counterexample ready: A resolves {witness.counterexample.A}, B resolves {witness.counterexample.B}.
        </p>
      )}
      {witness && open && (
        <div className="flex flex-col gap-3">
          <p className="text-[16px] leading-relaxed text-ink">
            <span className="text-dim">Counterexample: </span>
            {witness.counterexample.world}. Then A resolves <b className="text-emerald">{witness.counterexample.A}</b> and B resolves{' '}
            <b className="text-crimson">{witness.counterexample.B}</b>, so A does not imply B.
          </p>
          <div className="flex items-center gap-2 text-[14px] text-dim">
            Evidence hash <CopyHex value={witness.witnessHash} />
          </div>
          <pre className="num max-h-[240px] overflow-auto rounded-md bg-panel p-3 text-[14px] leading-[1.55] text-ink">
            {JSON.stringify({ ...witness, witnessHash: undefined }, null, 2)}
          </pre>
        </div>
      )}
    </HudCard>
  );
}
