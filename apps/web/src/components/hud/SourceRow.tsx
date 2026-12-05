import type { Source } from '@/lib/protocol';
import { IS_MAINNET } from '@/lib/chain';

const LABEL: Record<Source, string> = { onchain: 'Onchain read', fixture: IS_MAINNET ? 'Snapshot fixture, not live' : 'Fork fixture', event: 'Contract event' };

/** Value row with a source tooltip: Onchain read · Fork fixture · Contract event. */
export function SourceRow({ label, value, source, hint, strong }: { label: string; value: React.ReactNode; source: Source; hint?: string; strong?: boolean }) {
  return (
    <div className="group relative flex items-baseline justify-between gap-4 border-b border-dashed border-edge py-2 last:border-0">
      <span className="text-[15px] text-dim">
        {label}
        {hint && <span className="num ml-2 text-[14px] text-dim">{hint}</span>}
      </span>
      <span className={strong ? 'num text-[16px] font-medium text-ink' : 'num text-[15px] text-ink'}>{value}</span>
      <span className="num pointer-events-none absolute -top-6 right-0 z-10 whitespace-nowrap rounded bg-ink px-2 py-1 text-[14px] text-raised opacity-0 transition-opacity duration-150 group-hover:opacity-100">
        Source · {LABEL[source]}
      </span>
    </div>
  );
}
