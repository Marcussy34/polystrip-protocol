import { short } from '@/lib/format';
import type { TxRef } from '@/lib/protocol';
import { CopyHex, Details } from './CopyHex';

export function TxCard({ tx, accent = 'emerald' }: { tx: TxRef; accent?: 'emerald' | 'cyan' | 'crimson' | 'violet' }) {
  return (
    <div className="animate-line-in flex flex-col gap-1 rounded-md border border-dashed border-edge bg-raised px-3 py-2 text-[14px]">
      <div className="num flex items-center justify-between gap-3">
        <span style={{ color: `var(--color-${accent === 'cyan' ? 'ink' : accent})` }}>✓ {tx.label}</span>
        <span className="text-dim">block {tx.block.toLocaleString('en-US')}</span>
        <CopyHex value={tx.hash} head={8} tail={4} link="tx" />
      </div>
      <Details>
        <span>tx {tx.hash}</span>
      </Details>
    </div>
  );
}

export function ErrorLine({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="num mt-2 rounded-md bg-slash-tint px-3 py-2 text-[14px] text-crimson">✕ {error instanceof Error ? error.message : String(error)}</div>;
}

export { short };
