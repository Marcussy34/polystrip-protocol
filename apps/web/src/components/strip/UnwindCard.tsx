'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { IS_LIVE_MARKETS, IS_MAINNET } from '@/lib/chain';
import { solverIntentJson } from '@/lib/solverIntent';
import type { Hex } from 'viem';
import { ONE, unwindQuote } from '@shared/math';
import { defaultMinOut, solverFairPayout } from '@/lib/solverQuote';
import { native, pairs, parseShares, usd } from '@/lib/format';
import { useAction } from '@/hooks/useProtocol';
import { ErrorLine, NeonButton, SourceRow, TxCard } from '@/components/hud';

const DEFAULT_PAIRS = IS_MAINNET ? 2 : 4;

/** Exit without gas: sign an intent + permit; the Solver agent sends the transaction. */
export function UnwindSection({
  edgeId,
  spread,
  cost,
  solverFeeBps,
  bids,
}: {
  edgeId: Hex;
  spread: bigint;
  cost: bigint;
  solverFeeBps: bigint;
  /** Mainnet: snapshot CLOB bids for this pair. The Solver prices from bids, not asks. */
  bids?: { bidYesB: bigint; bidNoA: bigint };
}) {
  // Fork: 4 pairs (matching demo-run.sh) so the remaining 6 stay available for settlement & claim.
  // Mainnet: 2 pairs (half of the 5-pair minimum strip, matching the Solver CLI's --quote default).
  const [raw, setRaw] = useState(String(DEFAULT_PAIRS));
  const parsed = parseShares(raw);
  const cap = BigInt(DEFAULT_PAIRS) * ONE;
  const amount = spread === 0n ? 0n : parsed > 0n && parsed <= spread ? parsed : spread < cap ? spread : cap;
  // Fork: demo Solver pays the ask-based quote. Mainnet: the Solver pays bid-based fair value
  // (bids - taker fees - margin) and declines any minimum above it, so pre-fill 3% below that.
  // Live-market fork: the demo Solver pays bid-based fair value too (snapshot bids), still via the demo signer.
  const bidPriced = IS_MAINNET || (IS_LIVE_MARKETS && !!bids);
  const quote = bidPriced ? (bids ? solverFairPayout(amount, bids.bidYesB, bids.bidNoA) : 0n) : unwindQuote(amount, cost, solverFeeBps);
  const suggestedMin = IS_MAINNET ? defaultMinOut(quote) : quote - quote / 200n;
  // Mainnet: editable. null = follow the suggestion as the amount changes.
  const [minRaw, setMinRaw] = useState<string | null>(null);
  const minOut = IS_MAINNET && minRaw !== null ? parseShares(minRaw) : suggestedMin;
  const unwind = useAction((p, id: Hex, amt: bigint, min: bigint) => p.unwind(id, amt, min));
  // Mainnet: the hosted app holds no Solver key. The wallet signs; the Solver CLI submits fillUnwind.
  const sign = useAction((p, id: Hex, amt: bigint, min: bigint) => p.signUnwind(id, amt, min));
  const r = unwind.data;
  const action = IS_MAINNET ? sign : unwind;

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
      {IS_MAINNET ? (
        <>
          <SourceRow
            label="Solver fair value"
            hint={`for ${pairs(amount)}: bids − taker fees − $0.02 margin, snapshot`}
            value={<span className="num">{bids ? usd(quote) : '--'}</span>}
            source="fixture"
          />
          <div className="my-1.5 flex items-center justify-between gap-2 text-[15px]">
            <label htmlFor="unwind-min" className="text-dim">
              Minimum you accept (USDC.e)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id="unwind-min"
                type="text"
                inputMode="decimal"
                value={minRaw ?? (Number(suggestedMin) / 1e6).toFixed(2)}
                onChange={(e) => setMinRaw(e.target.value)}
                className="num h-11 w-24 rounded-md border border-ink bg-white px-2 text-right text-[15px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-cyan"
              />
              {minRaw !== null && (
                <button type="button" onClick={() => setMinRaw(null)} className="num h-11 rounded-md border border-ink bg-raised px-3 text-[14px] text-ink hover:bg-panel">
                  Reset
                </button>
              )}
            </div>
          </div>
          <p className="text-[13px] text-dim">
            Pre-filled 3% below the snapshot fair value. The Solver re-prices from live bids and declines a minimum above fair. Live figure:{' '}
            <code className="num">{`pnpm --filter @polystrip/agents solver:mainnet -- --quote ${edgeId} ${amount}`}</code>
          </p>
          {minOut <= 0n && <p className="text-[14px] text-crimson">Enter a minimum above $0.00{bids ? '' : ' (no snapshot bids for this pair: run the quote command above)'}.</p>}
        </>
      ) : (
        <>
          <SourceRow label="Solver pays you" hint={`for ${pairs(amount)}, after ${Number(solverFeeBps)} bps fee`} value={<span className="num">{usd(quote)}</span>} source="fixture" />
          <SourceRow label="Minimum you accept" value={<span className="num">{usd(minOut)}</span>} source="fixture" />
        </>
      )}
      <div className="mt-2 flex items-center gap-3">
        <NeonButton variant="ghost" busy={action.isPending} disabled={amount === 0n || amount > spread || minOut <= 0n || action.blocked} onClick={() => action.run(edgeId, amount, minOut)}>
          {IS_MAINNET ? `Sign exit intent for ${pairs(amount)}` : `Sign and exit ${pairs(amount)}`}
        </NeonButton>
        <span className="text-[14px] text-dim">{IS_MAINNET ? 'Wallet signs, no gas · Solver CLI submits' : 'Demo signer · no wallet pop-up'}</span>
      </div>
      {IS_MAINNET && sign.data && <SignedIntent json={solverIntentJson(sign.data)} />}
      {r && (
        <div className="mt-2 flex flex-col gap-1">
          <TxCard tx={r.tx} />
          <SourceRow label="You received" value={<span className="num text-emerald">{usd(r.usdcOut)}</span>} source="event" />
          <SourceRow label="Gas you paid" value={<span className="num text-emerald">{native(r.nativeBefore - r.nativeAfter)}</span>} source="onchain" strong />
        </div>
      )}
      <ErrorLine error={unwind.error ?? sign.error} />
    </div>
  );
}

/** Signed UnwindIntent + permit JSON for the Solver CLI (mainnet). */
function SignedIntent({ json }: { json: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <div className="flex items-center justify-between text-[14px]">
        <span className="text-dim">Signed intent · for {'solver --intent <file|->'}</span>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(json);
            setDone(true);
            setTimeout(() => setDone(false), 1200);
          }}
          className="num inline-flex h-9 items-center gap-1.5 rounded-md border border-ink bg-raised px-3 text-[14px] text-ink hover:bg-panel"
        >
          {done ? <Check className="size-3.5 text-emerald" /> : <Copy className="size-3.5" />} {done ? 'Copied' : 'Copy JSON'}
        </button>
      </div>
      <pre className="num max-h-56 overflow-auto rounded-md border border-dashed border-edge bg-raised px-3 py-2 text-[12px] leading-snug text-ink">{json}</pre>
      <p className="text-[13px] text-dim">Your pSpread moves only when the Solver fills this intent onchain at or above your minimum. Expires in 1 hour.</p>
    </div>
  );
}
