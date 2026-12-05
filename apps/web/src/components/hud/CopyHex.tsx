'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/cn';
import { short } from '@/lib/format';

/** Shortened hex; click copies the full value. */
export function CopyHex({ value, head = 6, tail = 4, className }: { value: string; head?: number; tail?: number; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      title={`${value}\nClick to copy`}
      onClick={(e) => {
        e.stopPropagation();
        navigator.clipboard?.writeText(value.replace(/^mock:/, ''));
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
      className={cn('num group inline-flex items-center gap-1 text-[14px] text-ink hover:text-cyan', className)}
    >
      {short(value, head, tail)}
      {done ? <Check className="size-3 text-emerald" /> : <Copy className="size-3 text-dim opacity-0 transition-opacity group-hover:opacity-100" />}
    </button>
  );
}

/** "details" toggle that reveals full hashes / raw values. */
export function Details({ label = 'details', children }: { label?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen((o) => !o)} className="num min-h-11 text-[14px] text-dim underline decoration-dotted underline-offset-4 hover:text-ink">
        {open ? `hide ${label}` : label}
      </button>
      {open && <div className="num mt-2 flex flex-col gap-1 break-all text-[14px] text-dim">{children}</div>}
    </div>
  );
}
