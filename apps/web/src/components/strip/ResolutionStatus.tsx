'use client';

import type { Hex } from 'viem';
import type { Payouts } from '@shared/math';
import { IS_MAINNET } from '@/lib/chain';
import { useChainNow, useP } from '@/hooks/useProtocol';
import type { LegStatus } from '@/lib/protocol';
import { CopyHex, HudCard, SourceRow } from '@/components/hud';

/** CTF payout numerators [YES, NO] in words. */
export function outcomeWord(p?: Payouts) {
  if (!p) return 'unresolved';
  if (p[0] > 0n && p[1] > 0n) return '50/50';
  return p[0] > 0n ? 'YES' : 'NO';
}

const etTime = (ts: number) =>
  new Date(ts * 1000).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';

function until(ts: number, now: number) {
  const s = ts - now;
  if (s <= 0) return 'awaiting UMA';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `in ${h}h ${m}m` : `in ${m}m`;
}

function LegRow({ name, leg, payouts, now }: { name: string; leg: LegStatus; payouts?: Payouts; now: number }) {
  const resolved = leg.payoutDenominator > 0n;
  return (
    <div className="flex flex-col gap-0.5 border-b border-dashed border-edge pb-2 last:border-b-0">
      <SourceRow
        label={`Leg ${name}`}
        hint={leg.expectedEnd ? `expected ${etTime(leg.expectedEnd)}${resolved ? '' : ` · ${until(leg.expectedEnd, now)}`}` : undefined}
        value={<span className={`num ${resolved ? 'text-emerald' : 'text-amber'}`}>{resolved ? `resolved · ${outcomeWord(payouts)}` : 'unresolved'}</span>}
        source="onchain"
      />
      <div className="num flex flex-wrap items-center gap-x-4 text-[13px] text-dim">
        <span>payoutDenominator {leg.payoutDenominator.toString()}</span>
        {leg.adapterResolved !== undefined && <span>adapter.resolved {String(leg.adapterResolved)}</span>}
        {leg.adapterPaused && <span className="text-crimson">adapter paused</span>}
        <span className="inline-flex items-center gap-1">condition <CopyHex value={leg.conditionId} /></span>
      </div>
    </div>
  );
}

/**
 * Live UmaCtfAdapter / CTF resolution status for the selected edge (Phase 7.4). On mainnet nobody can
 * force an outcome: settlement unlocks automatically once Polymarket's UmaCtfAdapter reports both legs.
 */
export function ResolutionStatus({ edgeId }: { edgeId: Hex }) {
  const now = useChainNow();
  const { data: res } = useP(['resolution', edgeId], (p) => p.getResolution(edgeId));
  if (!res?.legs) return null;
  return (
    <HudCard title="UmaCtfAdapter resolution" bodyClassName="flex flex-col gap-2 py-4">
      <LegRow name="A" leg={res.legs.A} payouts={res.A} now={now} />
      <LegRow name="B" leg={res.legs.B} payouts={res.B} now={now} />
      <p className="text-[14px] text-dim">
        {IS_MAINNET
          ? 'Read live from Polymarket CTF.payoutDenominator and UmaCtfAdapter.questions. Settlement unlocks when both legs resolve.'
          : 'Fork: outcomes are forced with the labelled reportPayouts impersonation below.'}
      </p>
    </HudCard>
  );
}
