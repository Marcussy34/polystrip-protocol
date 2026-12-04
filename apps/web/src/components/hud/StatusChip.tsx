import { cn } from '@/lib/cn';
import { accentVar, type Accent } from './HudCard';
import type { EdgeState } from '@/lib/protocol';

export const stateAccent: Record<EdgeState, Accent> = {
  PROPOSED: 'amber',
  CHALLENGED: 'violet',
  ACTIVE: 'emerald',
  REJECTED: 'crimson',
  FROZEN: 'amber',
  SETTLED: 'cyan',
};

/** Pill with a pulsing 6px dot and a mono caps label. */
export function StatusChip({ label, accent, pulse = true, className }: { label: string; accent: Accent; pulse?: boolean; className?: string }) {
  return (
    <span
      className={cn('num inline-flex items-center gap-1.5 rounded-full border px-2.5 py-[3px] text-[11px] font-medium uppercase tracking-[0.12em]', className)}
      style={{ ['--accent' as string]: accentVar(accent), color: accentVar(accent), borderColor: `color-mix(in srgb, ${accentVar(accent)} 45%, transparent)`, background: `color-mix(in srgb, ${accentVar(accent)} 10%, transparent)` }}
    >
      <span className={cn('size-1.5 rounded-full', pulse && 'animate-pulse-dot')} style={{ background: accentVar(accent) }} />
      {label}
    </span>
  );
}
