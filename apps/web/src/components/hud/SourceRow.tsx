import type { Source } from '@/lib/protocol';

const LABEL: Record<Source, string> = { onchain: 'Onchain read', fixture: 'Fork fixture', event: 'Contract event' };

/** Value row with a source tooltip: Onchain read · Fork fixture · Contract event. */
export function SourceRow({ label, value, source, hint, strong }: { label: string; value: React.ReactNode; source: Source; hint?: string; strong?: boolean }) {
  return (
    <div className="group relative flex items-baseline justify-between gap-4 border-b border-white/5 py-1.5 last:border-0">
      <span className="text-[13px] text-dim">
        {label}
        {hint && <span className="num ml-2 text-[11px] text-dim/80">{hint}</span>}
      </span>
      <span className={strong ? 'text-[15px] text-ink' : 'text-[13px] text-ink'}>{value}</span>
      <span className="num pointer-events-none absolute -top-6 right-0 z-10 whitespace-nowrap border border-edge bg-black/90 px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] text-cyan opacity-0 transition-opacity duration-150 group-hover:opacity-100">
        src · {LABEL[source]}
      </span>
    </div>
  );
}
