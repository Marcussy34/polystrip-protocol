'use client';

import { useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { explorerAddress, explorerTx } from '@/lib/chain';
import { cn } from '@/lib/cn';
import { short } from '@/lib/format';

/**
 * Shortened hex; click copies the full value. With `link`, adds a PolygonScan link on chain 137
 * (no link on the fork or for `mock:` hashes).
 */
export function CopyHex({ value, head = 6, tail = 4, className, link }: { value: string; head?: number; tail?: number; className?: string; link?: 'tx' | 'address' }) {
  const [done, setDone] = useState(false);
  const href = link === 'tx' ? explorerTx(value) : link === 'address' ? explorerAddress(value) : null;
  const copy = (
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
  if (!href) return copy;
  return (
    <span className="inline-flex items-center gap-1">
      {copy}
      <ExplorerLink href={href} />
    </span>
  );
}

/** Small "PolygonScan ↗" link in the ledger style. */
export function ExplorerLink({ href, label = 'PolygonScan' }: { href: string; label?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className="num inline-flex items-center gap-0.5 text-[13px] text-dim underline decoration-dotted underline-offset-4 hover:text-ink"
    >
      {label}
      <ExternalLink className="size-3" />
    </a>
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
