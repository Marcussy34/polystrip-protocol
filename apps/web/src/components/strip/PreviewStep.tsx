'use client';

import { useState } from 'react';
import type { Hex } from 'viem';
import { ONE, netCost, settle, type StripPreview } from '@shared/math';
import { pairs, parseShares, ratio, shares, usd } from '@/lib/format';
import { useAction, useP } from '@/hooks/useProtocol';
import type { Balances, Edge, Quote, Source } from '@/lib/protocol';
import { ErrorLine, HudCard, NeonButton, SourceRow, TxCard } from '@/components/hud';
import { StepTitle, type StepState } from './StepTitle';
import { IS_MAINNET } from '@/lib/chain';

const MIN = 5;

export function PreviewStep({ edge, quote, bal, state, onStripped }: { edge?: Edge; quote?: Quote; bal?: Balances; state: StepState; onStripped?: () => void }) {
  // Mainnet spends real USDC.e: default to the 5-pair minimum. Fork demo keeps 10.
  const [input, setInput] = useState(IS_MAINNET ? '5' : '10');
  const amount = parseShares(input);
  const valid = amount >= BigInt(MIN) * ONE;
  const { data: pv } = useP(['preview', edge?.id, amount.toString()], (p) => p.previewStrip(edge!.id, amount), !!edge && valid);
  const strip = useAction((p, id: Hex, amt: bigint, minOut: bigint) => p.strip(id, amt, minOut));
  const n = pairs(amount);
  const cost = quote && valid ? ((quote.askYesB + quote.askNoA) * amount) / ONE : 0n;

  return (
    <HudCard title={<StepTitle n={2} title="Preview and strip" state={state} />} meta="previewStrip()" disabled={state === 'locked'}>
      <label className="mb-3 flex flex-wrap items-center gap-3">
        <span className="text-[16px] font-medium text-ink">How many pairs?</span>
        <input
          type="text"
          inputMode="numeric"
          min={MIN}
          step={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          className="num h-11 w-28 rounded-md border border-ink bg-white px-3 text-[16px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-cyan"
        />
        {!valid && <span className="text-[14px] text-crimson">Minimum {MIN}</span>}
      </label>
      {pv && quote ? <Rows pv={pv} cost={cost} amount={amount} n={n} /> : <p className="py-2 text-[16px] text-dim">{edge ? `Enter at least ${MIN} pairs.` : 'This pair is not active yet.'}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-3.5">
        <NeonButton busy={strip.isPending} disabled={!pv || !edge || edge.state !== 'ACTIVE' || strip.blocked} onClick={() => edge && pv && strip.run(edge.id, amount, pv.advance - pv.advance / 200n).then((r) => r && onStripped?.())}>
          Strip {n}
        </NeonButton>
        <span className="text-[14px] text-dim">Reverts if you would get 0.5% less</span>
      </div>
      {strip.data && <div className="mt-2"><TxCard tx={strip.data} /></div>}
      <ErrorLine error={strip.error} />
      {bal && edge && (
        <div className="mt-5 border-t border-dashed border-edge pt-4">
          <div className="num mb-2 text-[14px] text-dim">Your balances</div>
          <div className="num grid grid-cols-2 gap-3 text-[15px] sm:grid-cols-4">
            <Bal k="USDC.e" v={usd(bal.usdc)} />
            <Bal k="YES (B)" v={shares(bal.yesB[edge.id] ?? 0n)} />
            <Bal k="NO (A)" v={shares(bal.noA[edge.id] ?? 0n)} />
            <Bal k="Spread" v={shares(bal.pSpread[edge.id] ?? 0n)} />
          </div>
        </div>
      )}
    </HudCard>
  );
}

function Bal({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <div className="font-[family-name:var(--font-display)] text-[14px] text-dim">{k}</div>
      <div className="text-ink">{v}</div>
    </div>
  );
}

function Rows({ pv, cost, amount, n }: { pv: StripPreview & { source: Source }; cost: bigint; amount: bigint; n: string }) {
  const atRisk = netCost(cost, pv.advance);
  const perPairAdvance = (pv.advance * ONE) / amount;
  const perPairCost = (cost * ONE) / amount;
  const riskPerPair = netCost(perPairCost, perPairAdvance);
  // Spread world (A NO, B YES): what you keep per pair after the vault takes its $1.00.
  const payout = settle(ONE, [0n, 1n], [1n, 0n]).spread;
  return (
    <div>
      <SourceRow label="Cost to buy both legs" hint={`for ${n}`} value={<span className="num">{usd(cost)}</span>} source="fixture" />
      <SourceRow label="Cash the vault gives you now" hint={`for ${n}`} value={<span className="num text-amber">{usd(pv.advance)}</span>} source={pv.source} strong />
      <SourceRow label="Time discount + fee" hint={`for ${n}`} value={<span className="num">−{usd(pv.discount + pv.fee)}</span>} source={pv.source} />
      <SourceRow label="Your money at risk" hint={`for ${n}`} value={<span className="num">{usd(atRisk)}</span>} source={pv.source} strong />
            <SourceRow
        label="Payout if the spread lands"
        value={<span className="num">{usd(payout)} per pair <span className="text-dim">· {ratio(Number(payout) / Number(riskPerPair))} your risk</span></span>}
        source={pv.source}
      />
    </div>
  );
}
