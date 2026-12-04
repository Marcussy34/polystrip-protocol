'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { MoreHorizontal, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/cn';
import { MOCK_MODE, demoTrader } from '@/lib/chain';
import { toNum, usdN } from '@/lib/format';
import { useAction, useP } from '@/hooks/useProtocol';
import { CopyHex, Ticker } from '@/components/hud';

const TABS = [
  { href: '/', label: 'Markets' },
  { href: '/audit', label: 'Rule Audit' },
  { href: '/strip', label: 'Strip' },
  { href: '/stress', label: 'Stress Test' },
];

function Menu() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const reset = useAction((p) => p.demo.reset());
  useEffect(() => {
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  return (
    <div ref={box} className="relative">
      <button aria-label="More" onClick={() => setOpen((o) => !o)} className="grid size-8 place-items-center border border-white/10 text-dim hover:text-ink">
        <MoreHorizontal className="size-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-30 w-60 border border-white/10 bg-[#0a0f1c]/95 p-1 backdrop-blur-md">
          <button
            disabled={reset.isPending}
            onClick={() => reset.run().then(() => setOpen(false))}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-ink hover:bg-white/5 disabled:opacity-50"
          >
            <RotateCcw className="size-3.5 text-crimson" /> {reset.isPending ? 'Resetting…' : 'Reset demo'}
          </button>
          {demoTrader && (
            <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] px-3 py-2 text-[12px] text-dim">
              Demo signer <CopyHex value={demoTrader.address} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function TopNav() {
  const path = usePathname();
  const { data: vault } = useP(['vault'], (p) => p.getVault());
  const tvl = vault ? toNum(vault.seniorAssets + vault.juniorAssets) : 0;
  const isOn = (href: string) => (href === '/' ? path === '/' : path.startsWith(href));

  return (
    <header className="sticky top-0 z-10 h-14 border-b border-white/[0.06] bg-void/80 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-[1400px] items-center gap-6 px-6">
        <Link href="/" className="no-underline">
          <span className="font-[family-name:var(--font-hero)] text-[16px] font-black tracking-[0.18em] text-cyan">POLYSTRIP</span>
        </Link>
        <nav className="flex h-full items-stretch">
          {TABS.map((t) => (
            <Link
              key={t.href}
              href={t.href}
              className={cn('flex items-center border-b-2 px-3 text-[13px] font-medium no-underline transition-colors duration-150', isOn(t.href) ? 'border-cyan text-ink' : 'border-transparent text-dim hover:text-ink')}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <span className="num inline-flex items-center gap-1.5 rounded-full border border-white/10 px-2.5 py-1 text-[11px] text-ink">
            <span className={cn('size-1.5 rounded-full', MOCK_MODE ? 'animate-pulse-dot bg-crimson' : 'bg-emerald')} style={{ ['--accent' as string]: 'var(--color-crimson)' }} />
            Polygon Fork{MOCK_MODE && <span className="text-crimson"> · MOCK</span>}
          </span>
          <span className="num text-[12px] text-dim">
            TVL <Ticker value={tvl} format={usdN} flash="cyan" className="text-ink" />
          </span>
          <Menu />
        </div>
      </div>
    </header>
  );
}
