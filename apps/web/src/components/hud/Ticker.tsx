'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { accentVar, type Accent } from './HudCard';

interface TickerProps {
  value: number;
  format: (n: number) => string;
  /** Semantic color for the 600 ms flash after a change. */
  flash?: Accent;
  className?: string;
  glow?: boolean;
}

/** JetBrains Mono tabular number: counts old → new in 300 ms, then flashes its semantic color for 600 ms. */
export function Ticker({ value, format, flash = 'cyan', className, glow }: TickerProps) {
  const [shown, setShown] = useState(value);
  const [flashing, setFlashing] = useState(false);
  const prev = useRef(value);

  useEffect(() => {
    const from = prev.current;
    prev.current = value;
    if (from === value) return;
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 300);
      const e = 1 - (1 - k) ** 3;
      setShown(from + (value - from) * e);
      if (k < 1) raf = requestAnimationFrame(step);
      else {
        setFlashing(true);
        setTimeout(() => setFlashing(false), 600);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return (
    <span
      className={cn('num transition-colors duration-200', (flashing || glow) && 'glow-text', className)}
      style={{ ['--accent' as string]: accentVar(flash), color: flashing ? accentVar(flash) : undefined }}
    >
      {format(shown)}
    </span>
  );
}
