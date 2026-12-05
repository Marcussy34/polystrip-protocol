'use client';

import { useState } from 'react';
import type { Hex } from 'viem';
import { ONE, unwindQuote } from '@shared/math';
import { native, pairs, parseShares, usd } from '@/lib/format';
import { useAction } from '@/hooks/useProtocol';
import { ErrorLine, NeonButton, SourceRow, TxCard } from '@/components/hud';

/** Exit without gas: sign an intent + permit; the Solver agent sends the transaction. */
export function UnwindSection({ edgeId, spread, cost, solverFeeBps }: { edgeId: Hex; spread: bigint; cost: bigint; solverFeeBps: bigint }) {
  // Default to 4 pairs (matching demo-run.sh) so the remaining 6 pairs stay available for settlement & claim.
  const [raw, setRaw] = useState('4');
  const parsed = parseShares(raw);
  const amount = spread === 0n ? 0n : parsed > 0n && parsed <= spread ? parsed : spread < 4n * ONE ? spread : 4n * ONE;
  const quote = unwindQuote(amount, cost, solverFeeBps);
  const minOut = quote - quote / 200n;
  const unwind = useAction((p, id: Hex, amt: bigint, min: bigint) => p.unwind(id, amt, min));
  const r = unwind.data;

  return (
    <div className="flex flex-col gap-1">
      <div className="mb-1 flex items-baseline justify-between">
        <h3 className="text-[18px] font-semibold">Exit without gas</h3>
        <span className="num text-[14px] text-dim">EIP-712 intent · filled by Solver</span>
      </div>
      <SourceRow label="Spread you hold" value={<span className="num">{pairs(spread)}</span>} source="onchain" />
      <div className="my-1.5 flex items-center justify-between gap-2 text-[15px]">
        <label htmlFor="unwind-amt" className="text-dim">
          Unwind amount (pairs)
        </label>
        <div className="flex items-center gap-1.5">
          <input
            id="unwind-amt"
            type="text"
            inputMode="numeric"
            min="1"
            step="1"
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            className="num h-11 w-20 rounded-md border border-ink bg-white px-2 text-right text-[15px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-cyan"
          />
          <button
            type="button"
            onClick={() => setRaw(String(Math.floor(Number(spread) / 1e6)))}
            className="num h-11 rounded-md border border-ink bg-raised px-3 text-[14px] text-ink hover:bg-panel"
          >
            Max
          </button>
        </div>
      </div>
      <SourceRow label="Solver pays you" hint={`for ${pairs(amount)}, after ${Number(solverFeeBps)} bps fee`} value={<span className="num">{usd(quote)}</span>} source="fixture" />
      <SourceRow label="Minimum you accept" value={<span className="num">{usd(minOut)}</span>} source="fixture" />
      <div className="mt-2 flex items-center gap-3">
        <NeonButton variant="ghost" busy={unwind.isPending} disabled={amount === 0n || amount > spread || unwind.blocked} onClick={() => unwind.run(edgeId, amount, minOut)}>
          Sign and exit {pairs(amount)}
        </NeonButton>
        <span className="text-[14px] text-dim">Demo signer · no wallet pop-up</span>
      </div>
      {r && (
        <div className="mt-2 flex flex-col gap-1">
          <TxCard tx={r.tx} />
          <SourceRow label="You received" value={<span className="num text-emerald">{usd(r.usdcOut)}</span>} source="event" />
          <SourceRow label="Gas you paid" value={<span className="num text-emerald">{native(r.nativeBefore - r.nativeAfter)}</span>} source="onchain" strong />
        </div>
      )}
      <ErrorLine error={unwind.error} />
    </div>
  );
}
