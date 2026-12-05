'use client';

import { useState } from 'react';
import { ONE } from '@shared/math';
import { pct } from '@/lib/format';
import { IS_MAINNET } from '@/lib/chain';
import { MAINNET_V4_MAX_USDC } from '@/lib/v4';
import { useAction, useP } from '@/hooks/useProtocol';
import { CopyHex, ErrorLine, HudCard, NeonButton, TxCard } from '@/components/hud';
import type { TxRef } from '@/lib/protocol/types';

/** Fork: 2 sPolyUSDC demo swap. Mainnet: real wallet funds, capped at 1 sPolyUSDC (price-limited 1% from par). */
const SWAP_AMOUNT = IS_MAINNET ? MAINNET_V4_MAX_USDC : 2n * ONE;
const SWAP_LABEL = IS_MAINNET ? '1' : '2';

/** One row: why it exists, the two live numbers, the fee curve, the swap. */
export function V4ExitCard() {
  const { data: hook } = useP(['hookStatus'], (p) => p.getHookStatus());
  const swap = useAction((p, amt: bigint) => p.swapSeniorToUsdc(amt));
  const [lastTx, setLastTx] = useState<TxRef | null>(null);

  const feePct = hook ? `${(hook.feePips / 10_000).toFixed(2)}%` : '--';
  const utilPct = hook ? pct(hook.utilizationBps) : '--';

  return (
    <HudCard title="Uniswap v4 exit · sPolyUSDC / USDC.e" bodyClassName="py-5">
      <div className="flex flex-wrap items-center gap-x-9 gap-y-4">
        <div className="flex min-w-[280px] flex-1 flex-col gap-1.5">
          <p className="text-[16px] leading-normal text-ink">Senior sPolyUSDC savers exit without waiting for resolution.</p>
          {hook && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px] text-dim">
              <span>
                UtilizationFeeHook <CopyHex value={hook.hookAddress} link="address" />
              </span>
              <span>
                PoolManager <CopyHex value={hook.poolManager} link="address" />
              </span>
            </div>
          )}
        </div>
        <div>
          <div className="num text-[14px] text-dim">Utilization</div>
          <div className="num text-[32px] leading-tight">{utilPct}</div>
        </div>
        <div>
          <div className="num text-[14px] text-dim">Hook fee</div>
          <div className="num text-[32px] leading-tight">{feePct}</div>
        </div>
        <div className="num min-w-[240px] flex-1 text-[14px] text-dim">0.05% to 50% · 1.00% at 85% · 5.00% cap</div>
        <NeonButton
          variant="ghost"
          busy={swap.isPending}
          disabled={swap.blocked}
          onClick={async () => {
            const tx = await swap.mutateAsync([SWAP_AMOUNT]);
            setLastTx(tx);
          }}
        >
          {swap.isPending ? 'Swapping on v4…' : `Swap ${SWAP_LABEL} sPolyUSDC → USDC.e`}
        </NeonButton>
      </div>
      <ErrorLine error={swap.error} />
      {lastTx && (
        <div className="mt-3">
          <TxCard tx={lastTx} />
        </div>
      )}
    </HudCard>
  );
}
