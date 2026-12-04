'use client';

import type { Hex } from 'viem';
import { unwindQuote } from '@shared/math';
import { native, pairs, usd } from '@/lib/format';
import { useAction } from '@/hooks/useProtocol';
import { ErrorLine, NeonButton, SourceRow, TxCard } from '@/components/hud';

/** Exit without gas: sign an intent + permit; the Solver agent sends the transaction. */
export function UnwindSection({ edgeId, spread, cost, solverFeeBps }: { edgeId: Hex; spread: bigint; cost: bigint; solverFeeBps: bigint }) {
  const quote = unwindQuote(spread, cost, solverFeeBps);
  const minOut = quote - quote / 200n;
  const unwind = useAction((p, id: Hex, amt: bigint, min: bigint) => p.unwind(id, amt, min));
  const r = unwind.data;
  return (
    <div className="flex flex-col gap-1">
      <div className="mb-1 flex items-baseline justify-between">
        <h3 className="text-[13px] font-semibold">Exit without gas</h3>
        <span className="num text-[10.5px] text-dim">EIP-712 intent · filled by Solver</span>
      </div>
      <SourceRow label="Spread you hold" value={<span className="num">{pairs(spread)}</span>} source="onchain" />
      <SourceRow label="Solver pays you" hint={`for ${pairs(spread)}, after ${Number(solverFeeBps)} bps fee`} value={<span className="num">{usd(quote)}</span>} source="fixture" />
      <SourceRow label="Minimum you accept" value={<span className="num">{usd(minOut)}</span>} source="fixture" />
      <div className="mt-2 flex items-center gap-3">
        <NeonButton accent="violet" busy={unwind.isPending} disabled={spread === 0n || unwind.blocked} onClick={() => unwind.run(edgeId, spread, minOut)}>
          Sign and exit
        </NeonButton>
        <span className="text-[11px] text-dim">Demo signer · no wallet pop-up</span>
      </div>
      {r && (
        <div className="mt-2 flex flex-col gap-1">
          <TxCard tx={r.tx} accent="violet" />
          <SourceRow label="You received" value={<span className="num text-emerald">{usd(r.usdcOut)}</span>} source="event" />
          <SourceRow label="Gas you paid" value={<span className="num text-emerald">{native(r.nativeBefore - r.nativeAfter)}</span>} source="onchain" strong />
        </div>
      )}
      <ErrorLine error={unwind.error} />
    </div>
  );
}
