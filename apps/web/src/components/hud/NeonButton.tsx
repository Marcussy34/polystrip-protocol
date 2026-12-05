'use client';

import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { Accent } from './HudCard';

interface Props extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Kept for API compatibility; the ledger theme uses one ink colour for actions. */
  accent?: Accent;
  busy?: boolean;
  /** solid = primary (one per view), ghost = secondary outline. */
  variant?: 'solid' | 'ghost';
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- props kept for API compatibility
export function NeonButton({ accent: _accent, busy, variant = 'solid', className, children, disabled, ...rest }: Props) {
  return (
    <button
      disabled={disabled || busy}
      className={cn(
        'inline-flex h-12 items-center justify-center gap-2 rounded-md px-5 text-[15px] font-medium disabled:cursor-not-allowed',
        variant === 'solid'
          ? 'bg-ink text-raised hover:bg-[#12322b] disabled:bg-panel disabled:text-dim'
          : 'border border-ink bg-raised text-ink hover:bg-panel disabled:border-edge disabled:text-dim',
        className,
      )}
      {...rest}
    >
      {busy && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}
