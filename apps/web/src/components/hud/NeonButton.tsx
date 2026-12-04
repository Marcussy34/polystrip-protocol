'use client';

import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import { accentVar, type Accent } from './HudCard';

interface Props extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  accent?: Accent;
  busy?: boolean;
  variant?: 'solid' | 'ghost';
}

export function NeonButton({ accent = 'cyan', busy, variant = 'solid', className, children, disabled, ...rest }: Props) {
  const c = accentVar(accent);
  return (
    <button
      disabled={disabled || busy}
      className={cn(
        'num inline-flex h-9 items-center justify-center gap-2 border px-4 text-[12px] font-medium uppercase tracking-[0.12em] transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-40',
        variant === 'solid' ? 'text-void hover:brightness-110' : 'bg-transparent hover:bg-white/5',
        className,
      )}
      style={{ ['--accent' as string]: c, borderColor: c, background: variant === 'solid' ? c : undefined, color: variant === 'solid' ? '#05070d' : c }}
      {...rest}
    >
      {busy && <Loader2 className="size-3.5 animate-spin" />}
      {children}
    </button>
  );
}
