'use client';

import type { Hex } from 'viem';
import { fx } from '@/lib/fixtures';
import { ONE, pairCost, payoutMultiple } from '@shared/math';
import { ratio } from '@/lib/format';
import { useAction, useP } from '@/hooks/useProtocol';
import { ErrorLine, HudCard, NeonButton } from '@/components/hud';
import { FlashCrash } from '@/components/stress/FlashCrash';
import { AsymmetricSplit } from '@/components/stress/AsymmetricSplit';
import { IS_MAINNET } from '@/lib/chain';
import { IS_LIVE_MARKETS } from '@/lib/marketSet';

// Dedicated stress-test pair so /stress can be prepared independently of /strip's clean-pair flow.
// Pinned fork: eth-1700-1600 (Dec 4 ladder). Live-market fork: the Dec 7 ladder (fx.stress.pairId),
// because /strip settles the Dec 6 pair and CTF payouts are immutable once resolved.
const STRESS_PAIR_ID = IS_LIVE_MARKETS ? fx.stress.pairId : 'eth-1700-1600';
const STRIP_LADDER = IS_LIVE_MARKETS ? 'Dec 6' : 'Dec 4';

export default function StressPage() {
  return IS_MAINNET ? <MainnetNotice /> : <ForkStress />;
}

/**
 * Beat 3 cannot run on live Polygon: nobody can force a 45% crash or a [1, 1] UMA split, and
 * MockLendingVault is not deployed on 137. The harness stays on the labelled Anvil fork.
 */
function MainnetNotice() {
  return (
    <div className="flex flex-col gap-7">
      <div className="max-w-[780px]">
        <div className="num mb-1.5 text-[14px] text-dim">Stress test · fork only</div>
        <h1 className="font-[family-name:var(--font-hero)] text-[40px] font-normal leading-[1.05] tracking-[-0.8px] [text-wrap:balance]">Beat 3 runs on the labelled Anvil fork.</h1>
      </div>
      <HudCard title="Disabled on Polygon Mainnet (137)">
        <div className="flex flex-col gap-3 text-[16px] leading-relaxed text-dim">
          <p>
            The counterfactual harness forces a <span className="text-ink">45% flash crash</span> against a 2x lending benchmark and a <span className="text-ink">[1, 1] 50/50 UMA split</span>. Neither can be forced on live
            Polygon, and the <span className="num text-ink">MockLendingVault</span> benchmark is not deployed on mainnet.
          </p>
          <p>
            Run it against the local fork (chain 31337): <span className="num text-ink">NEXT_PUBLIC_CHAIN_ID=31337 pnpm --filter web dev</span> after <span className="num text-ink">./scripts/deploy-fork.sh</span>. Every screen there carries the simulation banner.
          </p>
        </div>
      </HudCard>
    </div>
  );
}

function ForkStress() {
  const { data: edges = [] } = useP(['edges'], (p) => p.listEdges());
  const { data: quotes = [] } = useP(['quotes'], (p) => p.getQuotes());
  const { data: bal } = useP(['balances'], (p) => p.getBalances());

  const edge =
    edges.find((e) => e.pairId === STRESS_PAIR_ID && (e.state === 'ACTIVE' || e.state === 'SETTLED')) ??
    edges.find((e) => e.pairId === fx.stress.pairId && (e.state === 'ACTIVE' || e.state === 'SETTLED'));
  const activePairId = edge?.pairId ?? STRESS_PAIR_ID;
  const q = quotes.find((x) => x.pairId === activePairId) ?? quotes[0];
  const { data: a } = useP(['preview1', edge?.id], (p) => p.previewStrip(edge!.id, ONE), !!edge);
  const eff = q && a ? ratio(payoutMultiple(pairCost(q.askYesB, q.askNoA), a.advance)) : '--';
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
    <div className="flex flex-col gap-7">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="max-w-[780px]">
          <div className="num mb-1.5 text-[14px] text-dim">Stress test · Anvil fork</div>
          <h1 className="font-[family-name:var(--font-hero)] text-[40px] font-normal leading-[1.05] tracking-[-0.8px] [text-wrap:balance]">Break the market. A stripped spread has nothing to liquidate.</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-dim">
            Uses dedicated pair <span className="num text-ink">{STRESS_PAIR_ID}</span>. If you already settled the {STRIP_LADDER} ladder on <span className="num text-ink">/strip</span>, click <span className="num text-ink">Reset demo</span> in the top bar first (CTF payouts are immutable once resolved).
          </p>
        </div>
        {(!edge || spread === 0n) && (
          <NeonButton busy={prepare.isPending} disabled={prepare.blocked} onClick={() => prepare.run()}>
            Prepare stress edge (activate + strip 10)
          </NeonButton>
        )}
      </div>

      {prepare.error && <ErrorLine error={prepare.error} />}

      {!edge ? (
        <HudCard title="Stress edge not active yet">
          <p className="text-[16px] text-dim">
            Click <span className="text-ink">Prepare stress edge</span> above to activate <span className="num text-ink">{STRESS_PAIR_ID}</span> and strip 10 pairs for the Flash Crash &amp; 50/50 Split tests.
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
