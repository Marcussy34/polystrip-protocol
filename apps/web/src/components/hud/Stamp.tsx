import { cn } from '@/lib/cn';
import { accentVar, type Accent } from './HudCard';

/** Bordered mono stamp rotated −6° that scales in. `sm` fits in a card header. */
export function Stamp({ label, accent, size = 'md', className }: { label: string; accent: Accent; size?: 'sm' | 'md'; className?: string }) {
  return (
    <span
      className={cn(
        'num inline-block shrink-0 animate-stamp-in whitespace-nowrap bg-raised font-medium uppercase',
        size === 'sm' ? 'border-2 px-2 py-px text-[14px] tracking-[0.12em]' : 'border-[3px] px-3 py-1 text-[20px] tracking-[0.14em]',
        className,
      )}
      style={{ color: accentVar(accent), borderColor: accentVar(accent) }}
    >
      {label}
    </span>
  );
}
