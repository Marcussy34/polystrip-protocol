import { cn } from '@/lib/cn';

export type Accent = 'cyan' | 'emerald' | 'violet' | 'crimson' | 'amber';
export const accentVar = (a: Accent) => `var(--color-${a})`;

interface HudCardProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  /** Plain-words title, shown in the folder tab, e.g. "Rule diff". */
  title?: React.ReactNode;
  /** Small secondary text for the technical name, e.g. "UmaCtfAdapter.questions(questionID)". */
  meta?: string;
  accent?: Accent;
  /** Offset ink shadow. Use on ONE card per screen. */
  primary?: boolean;
  scan?: boolean;
  disabled?: boolean;
  right?: React.ReactNode;
  bodyClassName?: string;
}

/** Folder-tab ledger panel: ink tab, cream body, 87/13 split rule on top. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- props kept for API compatibility
export function HudCard({ title, meta, accent = 'cyan', primary, disabled, right, className, bodyClassName, children, style, scan: _scan, ...rest }: HudCardProps) {
  return (
    <section
      aria-disabled={disabled || undefined}
      className={cn('hud-card transition-opacity duration-150', primary && 'hud-primary', disabled && 'pointer-events-none opacity-50', className)}
      style={{ ['--accent' as string]: accentVar(accent), ...style }}
      {...rest}
    >
      {title && <h2 className="hud-tab num truncate text-[14px] font-normal leading-none">{title}</h2>}
      <div className="hud-body">
        {(meta || right) && (
          <header className="rule-dashed flex min-h-12 items-center justify-between gap-3 px-5 py-2">
            {meta ? (
              <span title={meta} className="num truncate text-[14px] text-dim">
                {meta}
              </span>
            ) : (
              <span />
            )}
            {right}
          </header>
        )}
        <div className={cn('relative p-5', bodyClassName)}>{children}</div>
      </div>
    </section>
  );
}
