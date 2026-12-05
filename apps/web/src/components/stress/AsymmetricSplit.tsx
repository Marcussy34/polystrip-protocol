'use client';

import { useState } from 'react';
import type { Hex } from 'viem';
import { ONE, settle } from '@shared/math';
import { pairs, price, usd } from '@/lib/format';
import { useAction, useP } from '@/hooks/useProtocol';
import type { VaultState } from '@/lib/protocol';
import { ErrorLine, HudCard, NeonButton, SourceRow, Ticker } from '@/components/hud';

const A: [number, number] = [1, 0];
const B: [number, number] = [1, 1];

function Bar({ label, value, max, color, fill, sub }: { label: string; value: bigint; max: bigint; color: string; fill: string; sub?: string }) {
  const w = max === 0n ? 0 : Math.min(100, (Number(value < 0n ? -value : value) / Number(max)) * 100);
  return (
    <div className="grid grid-cols-[190px_minmax(0,1fr)_100px] items-center gap-3">
      <span className="text-[15px] text-ink">
        {label}
        {sub && <span className="block text-[14px] text-dim">{sub}</span>}
      </span>
      <div className="h-8 overflow-hidden border border-ink bg-panel">
        <div className="h-full origin-left transition-transform duration-[480ms] ease-[cubic-bezier(.77,0,.175,1)]" style={{ transform: `scaleX(${w / 100})`, background: fill }} />
      </div>
      <span className="num text-right text-[15px] font-medium" style={{ color }}>{usd(value)}</span>
    </div>
  );
}

export function AsymmetricSplit({ edgeId }: { edgeId: Hex }) {
  const { data: vault } = useP(['vault'], (p) => p.getVault());
  const { data: bal } = useP(['balances'], (p) => p.getBalances());
  const { data: res } = useP(['resolution', edgeId], (p) => p.getResolution(edgeId));
  const [snap, setSnap] = useState<{ pairs: bigint; vault: VaultState } | null>(null);
  const force = useAction(async (p, id: Hex) => {
    await p.demo.resolve(id, 'A', A);
    await p.demo.resolve(id, 'B', B);
    return p.demo.settle(id);
  });

  const n = snap?.pairs ?? bal?.pSpread[edgeId] ?? 0n;
  const w = settle(n, [BigInt(A[0]), BigInt(A[1])], [BigInt(B[0]), BigInt(B[1])]);
  const done = !!res?.settled && !!snap && !!vault;
  const jd = done ? vault!.juniorAssets - snap!.vault.juniorAssets : null;
  const sd = done ? vault!.seniorAssets - snap!.vault.seniorAssets : null;
  const ok = jd !== null && -jd === w.juniorShortfall && sd !== null && sd >= 0n;

  return (
    <HudCard
      title="[1,1] 50/50 split"
      meta="settle() waterfall"
      right={
        <NeonButton
          variant="ghost"
          busy={force.isPending}
          disabled={!!res?.settled || force.blocked || n === 0n}
          onClick={() => {
            if (vault && bal) setSnap({ pairs: bal.pSpread[edgeId] ?? 0n, vault });
            force.run(edgeId);
          }}
        >
          Resolve A YES, B 50/50
        </NeonButton>
      }
    >
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-2.5">
          <div className="num text-[14px] text-dim">Who absorbs the shortfall · for {pairs(n)}</div>
          <Bar label="Owed to the vault" value={n} max={n} color="var(--color-ink)" fill="var(--color-cyan)" />
          <Bar label="Actually paid out" sub="half of YES (B), none of NO (A)" value={w.realized} max={n} color="var(--color-ink)" fill="var(--color-mint)" />
          <Bar label="Junior tranche absorbs" sub="first loss" value={-w.juniorShortfall} max={n} color="var(--color-junior-ink)" fill="repeating-linear-gradient(135deg, rgba(11,31,26,.35) 0 2px, transparent 2px 9px), var(--color-junior)" />
          <Bar label="Senior tranche loses" value={0n} max={n} color="var(--color-amber)" fill="var(--color-gold)" />
        </div>
        <div>
          <div className="text-[15px] text-dim">Senior share price · per share</div>
          <Ticker value={vault ? Number(vault.seniorSharePrice) / Number(ONE) : 1} format={(x) => `$${x.toFixed(4)}`} flash="emerald" className="text-[32px] text-amber" />
          <div className="mt-1">
            <SourceRow label="Junior share price · per share" value={<span className="num text-junior-ink">{vault ? price(vault.juniorSharePrice) : '--'}</span>} source="onchain" />
            <SourceRow label="Junior assets change" value={<span className="num">{jd === null ? '--' : usd(jd)}</span>} source="onchain" />
            <SourceRow label="Senior assets change" value={<span className="num">{sd === null ? '--' : usd(sd)}</span>} source="onchain" />
            <SourceRow label="Vault matches the math" value={<span className={`num ${ok ? 'text-emerald' : done ? 'text-crimson' : 'text-dim'}`}>{done ? (ok ? '✓ Confirmed' : '✕ Mismatch') : '--'}</span>} source="onchain" strong />
          </div>
        </div>
      </div>
      <ErrorLine error={force.error} />
    </HudCard>
  );
}
