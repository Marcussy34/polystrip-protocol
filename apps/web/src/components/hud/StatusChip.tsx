import { cn } from '@/lib/cn';
import type { Accent } from './HudCard';
import type { EdgeState } from '@/lib/protocol';

export const stateAccent: Record<EdgeState, Accent> = {
  PROPOSED: 'amber',
  CHALLENGED: 'violet',
  ACTIVE: 'emerald',
  REJECTED: 'crimson',
  FROZEN: 'amber',
  SETTLED: 'cyan',
};

/** State is carried by shape, not just colour: filled dot, hollow ring, or cross. */
function Mark({ accent }: { accent: Accent }) {
  if (accent === 'crimson')
    return (
      <svg aria-hidden className="size-2.5 shrink-0" viewBox="0 0 10 10">
        <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="var(--color-crimson)" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  if (accent === 'amber' || accent === 'violet') return <span aria-hidden className="size-[9px] shrink-0 rounded-full border-2 border-ink" />;
  return <span aria-hidden className="size-[9px] shrink-0 rounded-full" style={{ background: accent === 'emerald' ? 'var(--color-emerald)' : 'var(--color-ink)' }} />;
}

export function StatusChip({ label, accent, className }: { label: string; accent: Accent; pulse?: boolean; className?: string }) {
  // Sentence-case SHOUTED enum labels; leave already-cased labels alone.
  const caps = label === label.toUpperCase() ? label.charAt(0) + label.slice(1).toLowerCase() : label;
  return (
    <span className={cn('inline-flex items-center gap-2 whitespace-nowrap text-[14px] text-ink', className)}>
      <Mark accent={accent} />
      {caps}
    </span>
  );
}
