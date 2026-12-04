'use client';

import { useState } from 'react';
import type { Hex } from 'viem';
import { ONE, efficiency, netCost, settle, type StripPreview } from '@shared/math';
import { pairs, parseShares, ratio, shares, usd } from '@/lib/format';
import { useAction, useP } from '@/hooks/useProtocol';
import type { Balances, Edge, Quote, Source } from '@/lib/protocol';
import { ErrorLine, HudCard, NeonButton, SourceRow, TxCard } from '@/components/hud';
import { StepTitle, type StepState } from './StepTitle';

const MIN = 5;

export function PreviewStep({ edge, quote, bal, state, onStripped }: { edge?: Edge; quote?: Quote; bal?: Balances; state: StepState; onStripped?: () => void }) {
  const [input, setInput] = useState('10');
  const amount = parseShares(input);
  const valid = amount >= BigInt(MIN) * ONE;
  const { data: pv } = useP(['preview', edge?.id, amount.toString()], (p) => p.previewStrip(edge!.id, amount), !!edge && valid);
  const strip = useAction((p, id: Hex, amt: bigint, minOut: bigint) => p.strip(id, amt, minOut));
  const n = pairs(amount);
  const cost = quote && valid ? ((quote.askYesB + quote.askNoA) * amount) / ONE : 0n;

  return (
    <HudCard title={<StepTitle n={2} title="Preview and strip" state={state} />} meta="previewStrip()" disabled={state === 'locked'}>
      <label className="mb-2 flex items-center gap-3">
        <span className="text-[13px] text-dim">How many pairs?</span>
        <input
          type="number"
          min={MIN}
          step={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          className="num w-24 border border-white/15 bg-black/60 px-3 py-1.5 text-[15px] text-ink outline-none focus:border-cyan"
        />
        {!valid && <span className="text-[11px] text-amber">Minimum {MIN}</span>}
      </label>
      {pv && quote ? <Rows pv={pv} cost={cost} amount={amount} n={n} /> : <p className="py-2 text-[13px] text-dim">{edge ? `Enter at least ${MIN} pairs.` : 'This pair is not active yet.'}</p>}
      <div className="mt-3 flex items-center gap-3">
        <NeonButton busy={strip.isPending} disabled={!pv || !edge || edge.state !== 'ACTIVE' || strip.blocked} onClick={() => edge && pv && strip.run(edge.id, amount, pv.advance - pv.advance / 200n).then((r) => r && onStripped?.())}>
          Strip {n}
        </NeonButton>
        <span className="text-[11px] text-dim">Reverts if you would get 0.5% less</span>
      </div>
      {strip.data && <div className="mt-2"><TxCard tx={strip.data} /></div>}
      <ErrorLine error={strip.error} />
      {bal && edge && (
        <div className="mt-4 border-t border-white/[0.06] pt-3">
          <div className="mb-1 text-[12px] font-medium text-dim">Your balances</div>
          <div className="num grid grid-cols-4 gap-2 text-[13px]">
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
      <div className="font-[family-name:var(--font-display)] text-[11px] text-dim">{k}</div>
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
      <SourceRow label="Cash the vault gives you now" hint={`for ${n}`} value={<span className="num text-emerald">{usd(pv.advance)}</span>} source={pv.source} strong />
      <SourceRow label="Time discount + fee" hint={`for ${n}`} value={<span className="num">{usd(pv.discount + pv.fee)}</span>} source={pv.source} />
      <SourceRow label="Your money at risk" hint={`for ${n}`} value={<span className="num">{usd(atRisk)}</span>} source={pv.source} strong />
      <SourceRow label="Capital efficiency" value={<span className="num font-bold text-cyan">{ratio(efficiency(cost, pv.advance))}</span>} source={pv.source} strong />
      <SourceRow
        label="Payout if the spread lands"
        value={<span className="num">{usd(payout)} per pair <span className="text-dim">({ratio(Number(payout) / Number(riskPerPair))} your risk)</span></span>}
        source={pv.source}
      />
    </div>
  );
}
