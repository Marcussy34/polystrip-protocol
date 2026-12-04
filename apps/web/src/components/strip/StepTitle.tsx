import { cn } from '@/lib/cn';

export type StepState = 'done' | 'current' | 'locked';

/** Circled step number + plain title, used as a HudCard title. */
export function StepTitle({ n, title, state }: { n: number; title: string; state: StepState }) {
  return (
    <span className="flex items-center gap-2">
      <span
        className={cn(
          'num grid size-5 place-items-center rounded-full border text-[11px] font-bold',
          state === 'done' && 'border-emerald bg-emerald text-void',
          state === 'current' && 'border-cyan text-cyan',
          state === 'locked' && 'border-white/20 text-dim',
        )}
      >
        {state === 'done' ? '✓' : n}
      </span>
      <span className={state === 'locked' ? 'text-dim' : 'text-ink'}>{title}</span>
    </span>
  );
}
