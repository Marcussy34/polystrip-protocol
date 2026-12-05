'use client';

import { useRef } from 'react';
import type { Hex } from 'viem';
import { settle } from '@shared/math';
import { pairs, usd } from '@/lib/format';
import { useAction, useP } from '@/hooks/useProtocol';
import { ErrorLine, NeonButton, SourceRow, TxCard } from '@/components/hud';
import { IS_MAINNET } from '@/lib/chain';
import { outcomeWord } from './ResolutionStatus';

// Demo spread world: A resolves NO, B resolves YES.
const A_PAYOUT: [number, number] = [0, 1];
const B_PAYOUT: [number, number] = [1, 0];
// Mainnet: step 1 cannot be forced; it completes when Polymarket's UmaCtfAdapter reports both legs.
const STEPS = [IS_MAINNET ? 'Wait for UMA resolution' : 'Resolve both markets', 'Settle with the vault', 'Claim your payout'];

/** Settlement: three buttons, only the next one is lit. */
export function SettlementSection({ edgeId, spread }: { edgeId: Hex; spread: bigint }) {
  const { data: res } = useP(['resolution', edgeId], (p) => p.getResolution(edgeId));
  const held = useRef(spread);
  // Rows describe the pairs you still hold (exits reduce this). Frozen once settled.
  if (!res?.settled) held.current = spread;
  const none = !res?.settled && held.current === 0n;

  const resolve = useAction(async (p, id: Hex) => {
    await p.demo.resolve(id, 'A', A_PAYOUT);
    return p.demo.resolve(id, 'B', B_PAYOUT);
  });
  const settleEdge = useAction((p, id: Hex) => p.demo.settle(id));
  const claim = useAction((p, id: Hex) => p.claimSpread(id));
  const actions = [resolve, settleEdge, claim];

  const resolved = !!(res?.A && res?.B);
  const step = !resolved ? 0 : !res?.settled ? 1 : res.claimed === undefined ? 2 : 3;
  const expected = res?.A && res?.B ? settle(held.current, res.A, res.B) : null;

  return (
    <div className={`flex flex-col gap-1 ${none ? 'opacity-50' : ''}`} aria-disabled={none || undefined}>
      <h3 className="mb-1 text-[18px] font-semibold">Or hold to settlement</h3>
      {none && <p className="mb-1 text-[15px] text-dim">You hold no spread on this pair, so there is nothing to settle.</p>}
      <div className="flex flex-wrap gap-2">
        {STEPS.map((label, i) => (
          <NeonButton
            key={label}
            accent={i === step && !none ? (i === 2 ? 'emerald' : 'cyan') : 'cyan'}
            variant={i === step && !none ? 'solid' : 'ghost'}
            busy={actions[i].isPending}
            disabled={i !== step || none || actions[i].blocked || (IS_MAINNET && i === 0)}
            onClick={() => actions[i].run(edgeId)}
          >
            {i < step ? '✓ ' : `${i + 1} · `}
            {label}
          </NeonButton>
        ))}
      </div>
      <div className="mt-2">
        {resolved && <SourceRow label="Outcome" value={<span className="num">A: {outcomeWord(res?.A)} · B: {outcomeWord(res?.B)}</span>} source="onchain" />}
        {IS_MAINNET && !resolved && <p className="text-[14px] text-dim">Forced reportPayouts is fork only. Settlement unlocks automatically once UMA resolves both legs.</p>}
        {expected && held.current > 0n && <SourceRow label="Paid out" hint={`for ${pairs(held.current)}`} value={<span className="num">{usd(expected.realized)}</span>} source="fixture" />}
        {expected && held.current > 0n && <SourceRow label="Vault takes its $1.00 per pair" hint={`for ${pairs(held.current)}`} value={<span className="num">{usd(expected.senior)}</span>} source="fixture" />}
        {res?.claimed !== undefined && (
          <SourceRow label="Your payout" hint={`for ${pairs(held.current)}`} value={<span className="num text-[20px] font-medium text-emerald">{usd(res.claimed)}</span>} source="event" strong />
        )}
      </div>
      {claim.data && <TxCard tx={claim.data} />}
      <ErrorLine error={resolve.error ?? settleEdge.error ?? claim.error} />
    </div>
  );
}
