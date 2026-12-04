'use client';

import fx from '@shared/fixtures/fork-quotes.json';
import { ONE, efficiency, pairCost } from '@shared/math';
import { ratio } from '@/lib/format';
import { useP } from '@/hooks/useProtocol';
import { FlashCrash } from '@/components/stress/FlashCrash';
import { AsymmetricSplit } from '@/components/stress/AsymmetricSplit';

export default function StressPage() {
  const { data: edges = [] } = useP(['edges'], (p) => p.listEdges());
  const { data: quotes = [] } = useP(['quotes'], (p) => p.getQuotes());
  const edge = edges.find((e) => e.pairId === fx.stress.pairId);
  const q = quotes.find((x) => x.pairId === fx.stress.pairId);
  const { data: a } = useP(['preview1', edge?.id], (p) => p.previewStrip(edge!.id, ONE), !!edge);
  const eff = q && a ? ratio(efficiency(pairCost(q.askYesB, q.askNoA), a.advance)) : '…';

  return (
    <div className="flex flex-col gap-5">
      <div>
        <div className="text-[12px] font-medium text-crimson">Counterfactual stress test · Anvil fork</div>
        <h1 className="text-[22px] font-bold leading-tight">Break the market. A stripped spread has nothing to liquidate.</h1>
      </div>
      {edge && <FlashCrash edgeId={edge.id} effLabel={eff} />}
      {edge && <AsymmetricSplit edgeId={edge.id} />}
    </div>
  );
}
