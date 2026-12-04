import { cn } from '@/lib/cn';

export type Accent = 'cyan' | 'emerald' | 'violet' | 'crimson' | 'amber';
export const accentVar = (a: Accent) => `var(--color-${a})`;

interface HudCardProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  /** Plain-words title, e.g. "Rule check". */
  title?: React.ReactNode;
  /** Small secondary text for the technical name, e.g. "UmaCtfAdapter.questions(questionID)". */
  meta?: string;
  accent?: Accent;
  /** Corner brackets + glow. Use on ONE card per screen. */
  primary?: boolean;
  scan?: boolean;
  disabled?: boolean;
  right?: React.ReactNode;
  bodyClassName?: string;
}

export function HudCard({ title, meta, accent = 'cyan', primary, scan, disabled, right, className, bodyClassName, children, style, ...rest }: HudCardProps) {
  return (
    <section
      aria-disabled={disabled || undefined}
      className={cn('hud-card transition-[box-shadow,opacity] duration-300', primary && 'hud-primary glow-border', scan && 'hud-scan', disabled && 'pointer-events-none opacity-40 saturate-0', className)}
      style={{ ['--accent' as string]: accentVar(accent), ...style }}
      {...rest}
    >
      {(title || right) && (
        <header className="flex min-h-11 items-center justify-between gap-3 border-b border-white/[0.06] px-4 py-2">
          <div className="flex min-w-0 items-baseline gap-2">
            {title && <h2 className="truncate text-[14px] font-semibold text-ink">{title}</h2>}
            {meta && (
              <span title={meta} className="num truncate text-[10.5px] text-dim">
                {meta}
              </span>
            )}
          </div>
          {right}
        </header>
      )}
      <div className={cn('relative z-[1] p-4', bodyClassName)}>{children}</div>
    </section>
  );
}
