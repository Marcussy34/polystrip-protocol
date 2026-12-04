import { cn } from '@/lib/cn';
import { accentVar, type Accent } from './HudCard';

/** Bordered mono stamp rotated −6° that scales in. `sm` fits in a card header. */
export function Stamp({ label, accent, size = 'md', className }: { label: string; accent: Accent; size?: 'sm' | 'md'; className?: string }) {
  return (
    <span
      className={cn(
        'num glow-text inline-block shrink-0 animate-stamp-in whitespace-nowrap border-2 font-bold uppercase',
        size === 'sm' ? 'px-2 py-px text-[11px] tracking-[0.16em]' : 'px-3 py-1 text-lg tracking-[0.2em]',
        className,
      )}
      style={{ ['--accent' as string]: accentVar(accent), color: accentVar(accent), borderColor: accentVar(accent), background: 'rgba(5,7,13,0.75)' }}
    >
      {label}
    </span>
  );
}
