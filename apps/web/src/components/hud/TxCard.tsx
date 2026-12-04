import { short } from '@/lib/format';
import type { TxRef } from '@/lib/protocol';
import { CopyHex, Details } from './CopyHex';

export function TxCard({ tx, accent = 'emerald' }: { tx: TxRef; accent?: 'emerald' | 'cyan' | 'crimson' | 'violet' }) {
  return (
    <div className="animate-line-in flex flex-col gap-1 border border-white/[0.08] px-3 py-2 text-[12px]">
      <div className="num flex items-center justify-between gap-3">
        <span style={{ color: `var(--color-${accent})` }}>✓ {tx.label}</span>
        <span className="text-dim">block {tx.block.toLocaleString('en-US')}</span>
        <CopyHex value={tx.hash} head={8} tail={4} />
      </div>
      <Details>
        <span>tx {tx.hash}</span>
      </Details>
    </div>
  );
}

export function ErrorLine({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="num mt-2 text-[12px] text-crimson">✕ {error instanceof Error ? error.message : String(error)}</div>;
}

export { short };
