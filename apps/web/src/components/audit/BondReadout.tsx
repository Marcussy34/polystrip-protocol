'use client';

import { ArrowRight } from 'lucide-react';
import { toNum, usd, usdN } from '@/lib/format';
import type { BondReadout as Bond } from '@/lib/protocol';
import { CopyHex, Details, HudCard, Stamp, Ticker } from '@/components/hud';

const signed = (n: number) => `${n >= 0 ? '+' : ''}${usdN(n)}`;

/** Compact payoff strip that sits right under the action buttons. */
export function BondReadout({ bond, stake }: { bond?: Bond; stake?: bigint }) {
  return (
    <HudCard
      title="Bond result"
      accent={bond ? 'crimson' : 'cyan'}
      right={bond ? <Stamp label="Slashed" accent="crimson" size="sm" /> : undefined}
      bodyClassName="py-3"
    >
      {!bond ? (
        <p className="text-[13px] text-dim">
          The proposer has {stake !== undefined ? usd(stake) : 'a bond'} at stake during warmup. If the Hunter proves the rule is wrong, that bond moves to the Hunter.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div className="flex items-baseline gap-2">
            <span className="text-[12px] text-dim">Proposer</span>
            <Ticker value={toNum(bond.proposerDelta)} format={signed} flash="crimson" glow className="text-[28px] font-bold text-crimson" />
          </div>
          <ArrowRight className="size-5 text-dim" />
          <div className="flex items-baseline gap-2">
            <span className="text-[12px] text-dim">Hunter</span>
            <Ticker value={toNum(bond.hunterDelta)} format={signed} flash="emerald" glow className="text-[28px] font-bold text-emerald" />
          </div>
          <div className="ml-auto">
            <Details label="transactions">
              {bond.txs.map((t) => (
                <span key={t.hash + t.label} className="flex items-center gap-2">
                  {t.label} · block {t.block.toLocaleString('en-US')} <CopyHex value={t.hash} className="text-[11px]" />
                </span>
              ))}
            </Details>
          </div>
        </div>
      )}
    </HudCard>
  );
}
