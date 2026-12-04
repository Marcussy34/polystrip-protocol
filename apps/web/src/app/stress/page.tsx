'use client';

import type { Hex } from 'viem';
import fx from '@shared/fixtures/fork-quotes.json';
import { ONE, efficiency, pairCost } from '@shared/math';
import { ratio } from '@/lib/format';
import { useAction, useP } from '@/hooks/useProtocol';
import { ErrorLine, HudCard, NeonButton } from '@/components/hud';
import { FlashCrash } from '@/components/stress/FlashCrash';
import { AsymmetricSplit } from '@/components/stress/AsymmetricSplit';

// Dedicated stress-test pair so /stress can be prepared independently of /strip's eth-1800-1600 flow.
const STRESS_PAIR_ID = 'eth-1700-1600';

export default function StressPage() {
  const { data: edges = [] } = useP(['edges'], (p) => p.listEdges());
  const { data: quotes = [] } = useP(['quotes'], (p) => p.getQuotes());
  const { data: bal } = useP(['balances'], (p) => p.getBalances());

  const edge =
    edges.find((e) => e.pairId === STRESS_PAIR_ID && (e.state === 'ACTIVE' || e.state === 'SETTLED')) ??
    edges.find((e) => e.pairId === fx.stress.pairId && (e.state === 'ACTIVE' || e.state === 'SETTLED'));
  const activePairId = edge?.pairId ?? STRESS_PAIR_ID;
  const q = quotes.find((x) => x.pairId === activePairId) ?? quotes[0];
  const { data: a } = useP(['preview1', edge?.id], (p) => p.previewStrip(edge!.id, ONE), !!edge);
  const eff = q && a ? ratio(efficiency(pairCost(q.askYesB, q.askNoA), a.advance)) : '…';
  const spread = edge && bal ? (bal.pSpread[edge.id] ?? 0n) : 0n;

  const prepare = useAction(async (p) => {
    const activated = await p.demo.cleanEdge(STRESS_PAIR_ID);
    const id = activated.data?.edgeId as Hex | undefined;
    const targetId = id ?? edge?.id;
    if (targetId) {
      const prev = await p.previewStrip(targetId, 10n * ONE);
      await p.strip(targetId, 10n * ONE, (prev.advance * 99n) / 100n);
    }
    return activated;
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[12px] font-medium text-crimson">Counterfactual stress test · Anvil fork</div>
          <h1 className="text-[22px] font-bold leading-tight">Break the market. A stripped spread has nothing to liquidate.</h1>
          <p className="mt-1 text-[12px] text-dim">
            Uses dedicated pair <span className="num text-ink">{STRESS_PAIR_ID}</span>. If you already settled the Dec 4 ladder on <span className="num text-ink">/strip</span>, click <span className="num text-ink">Reset demo</span> in the top bar first (CTF payouts are immutable once resolved).
          </p>
        </div>
        {(!edge || spread === 0n) && (
          <NeonButton accent="cyan" busy={prepare.isPending} disabled={prepare.blocked} onClick={() => prepare.run()}>
            Prepare stress edge (activate + strip 10)
          </NeonButton>
        )}
      </div>

      {prepare.error && <ErrorLine error={prepare.error} />}

      {!edge ? (
        <HudCard title="Stress edge not active yet">
          <p className="text-[13px] text-dim">
            Click <span className="text-ink">Prepare stress edge</span> above to activate <span className="num text-cyan">{STRESS_PAIR_ID}</span> and strip 10 pairs for the Flash Crash &amp; 50/50 Split tests.
          </p>
        </HudCard>
      ) : (
        <>
          <FlashCrash edgeId={edge.id} effLabel={eff} />
          <AsymmetricSplit edgeId={edge.id} />
        </>
      )}
    </div>
  );
}
