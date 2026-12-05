'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { Hex } from 'viem';
import fx from '@shared/fixtures/fork-quotes.json';
import { useAction, useChainNow, useP } from '@/hooks/useProtocol';
import { ErrorLine, NeonButton } from '@/components/hud';
import { EdgeQueue } from '@/components/audit/EdgeQueue';
import { RuleDiff } from '@/components/audit/RuleDiff';
import { WitnessPanel } from '@/components/audit/WitnessPanel';
import { BondReadout } from '@/components/audit/BondReadout';

function Audit() {
  const now = useChainNow();
  const params = useSearchParams();
  const { data: edges = [] } = useP(['edges'], (p) => p.listEdges());
  const [selected, setSelected] = useState<Hex | null>((params.get('edge') as Hex | null) ?? null);
  const edge = edges.find((e) => e.id === selected);
  const { data: audit } = useP(['audit', edge?.id], (p) => p.getAudit(edge!.id), !!edge);

  const careless = useAction((p) => p.demo.carelessProposal());
  const hunter = useAction((p, id: Hex) => p.demo.hunterAudit(id));
  const clean = useAction((p) => p.demo.cleanEdge(fx.pairs[0].id));

  // Pin a selection so new pairs arriving at the top never move it.
  useEffect(() => {
    if (!edge && edges[0]) setSelected(edges[0].id);
  }, [edge, edges]);
  useEffect(() => {
    const id = careless.data?.data?.edgeId as Hex | undefined;
    if (id) setSelected(id);
  }, [careless.data]);

  const canAudit = !!edge && edge.state === 'PROPOSED' && now < edge.warmupEnd;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-6">
      <EdgeQueue edges={edges} selected={edge?.id} onSelect={setSelected} now={now} onClean={() => clean.run()} cleanBusy={clean.isPending} />

      <div className="flex min-w-0 flex-col gap-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="num mb-1.5 text-[14px] text-dim">Rule audit</div>
            <h1 className="font-[family-name:var(--font-hero)] text-[40px] font-normal leading-[1.05] tracking-[-0.8px] [text-wrap:balance]">{edge?.plain ?? 'Select a pair'}</h1>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <NeonButton accent="amber" variant="ghost" busy={careless.isPending} disabled={careless.blocked} onClick={() => careless.run()}>
              Run careless proposal
            </NeonButton>
            <NeonButton
              accent="violet"
              busy={hunter.isPending}
              disabled={!canAudit || hunter.blocked}
              onClick={() => {
                if (!edge) return;
                setSelected(edge.id);
                hunter.run(edge.id);
              }}
            >
              Run Hunter audit
            </NeonButton>
          </div>
        </div>
        <ErrorLine error={careless.error ?? hunter.error ?? clean.error} />

        {edge && <RuleDiff edge={edge} trapClass={audit?.witness?.trapClass} primary />}
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <BondReadout bond={audit?.bond} stake={edge?.bond} />
          <WitnessPanel witness={audit?.witness} />
        </div>
      </div>
    </div>
  );
}

export default function AuditPage() {
  return (
    <Suspense fallback={null}>
      <Audit />
    </Suspense>
  );
}
