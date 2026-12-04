'use client';

import { useState } from 'react';
import { ONE } from '@shared/math';
import { pct } from '@/lib/format';
import { useAction, useP } from '@/hooks/useProtocol';
import { CopyHex, HudCard, NeonButton, TxCard } from '@/components/hud';
import type { TxRef } from '@/lib/protocol/types';

export function V4ExitCard() {
  const { data: hook } = useP(['hookStatus'], (p) => p.getHookStatus());
  const swap = useAction((p, amt: bigint) => p.swapSeniorToUsdc(amt));
  const [lastTx, setLastTx] = useState<TxRef | null>(null);

  const feePct = hook ? `${(hook.feePips / 10_000).toFixed(2)}%` : '0.05%';
  const utilPct = hook ? pct(hook.utilizationBps) : '0.0%';

  return (
    <HudCard
      title="Uniswap v4 Secondary Exit Pool · sPolyUSDC / USDC.e"
      right={
        <span className="num rounded border border-cyan/30 bg-cyan/10 px-2 py-0.5 text-[11px] font-medium text-cyan">
          UtilizationFeeHook · {feePct} live fee
        </span>
      }
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[1.2fr_1fr_auto] md:items-center">
        <div className="flex flex-col gap-1.5 text-[13px]">
          <p className="text-ink">
            Senior <span className="num text-cyan">sPolyUSDC</span> savers can exit immediately on Polygon&apos;s live Uniswap v4{' '}
            <span className="num text-ink">PoolManager</span> without waiting for Polymarket resolution.
          </p>
          <p className="text-[12px] text-dim">
            Dynamic <span className="num text-ink">beforeSwap</span> curve: ≤50% util → 0.05% · 85% kink → 1.00% · 100% cap → 5.00% (protects LPs during liquidity stress).
          </p>
          {hook && (
            <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-dim">
              <span>
                Hook: <CopyHex value={hook.hookAddress} />
              </span>
              <span>
                PoolManager: <CopyHex value={hook.poolManager} />
              </span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-dim">Vault Utilization</div>
            <div className="num mt-0.5 text-[18px] font-bold text-ink">{utilPct}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-dim">Hook Dynamic Fee</div>
            <div className="num mt-0.5 text-[18px] font-bold text-cyan">{feePct}</div>
          </div>
        </div>

        <div className="flex flex-col items-stretch gap-2">
          <NeonButton
            accent="cyan"
            busy={swap.isPending}
            onClick={async () => {
              const tx = await swap.mutateAsync([2n * ONE]);
              setLastTx(tx);
            }}
          >
            {swap.isPending ? 'Swapping on v4…' : 'Swap 2 sPolyUSDC → USDC.e'}
          </NeonButton>
          {swap.error && <p className="text-[11px] text-rose-400">{String(swap.error.message)}</p>}
        </div>
      </div>

      {lastTx && (
        <div className="mt-3">
          <TxCard tx={lastTx} />
        </div>
      )}
    </HudCard>
  );
}
