'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { MoreHorizontal, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/cn';
import { CHAIN_LABEL, IS_MAINNET, MOCK_MODE, demoTrader } from '@/lib/chain';
import { WalletButton } from './WalletButton';
import { toNum, usdN } from '@/lib/format';
import { useAction, useP } from '@/hooks/useProtocol';
import { CopyHex, Ticker } from '@/components/hud';

const TABS = [
  { href: '/', label: 'Markets' },
  { href: '/audit', label: 'Rule Audit' },
  { href: '/strip', label: 'Strip' },
  { href: '/stress', label: 'Stress Test' },
];

/** Perforated ticket: the pair is the ticket, the spread stub tears off along the perforation. */
function Logo() {
  return (
    <svg aria-hidden width="30" height="30" viewBox="0 0 256 256">
      <path
        fill="#0f3933"
        d="M36 52H164V78a14 14 0 0 0 0 28V118a14 14 0 0 0 0 28V158a14 14 0 0 0 0 28V212H36a12 12 0 0 1-12-12V64a12 12 0 0 1 12-12Z"
      />
      <rect x="184" y="32" width="48" height="160" rx="10" fill="#97fce3" stroke="#0b1f1a" strokeWidth="10" />
    </svg>
  );
}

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
      <button aria-label="More" onClick={() => setOpen((o) => !o)} className="grid size-11 place-items-center rounded-md border border-ink bg-raised text-ink hover:bg-panel">
        <MoreHorizontal className="size-5" />
      </button>
      {open && (
        <div className="absolute right-0 top-12 z-30 w-64 rounded-md border border-ink bg-raised p-1 shadow-[4px_4px_0_0_var(--color-ink)]">
          <button
            disabled={reset.isPending || IS_MAINNET}
            title={IS_MAINNET ? 'Fork only: evm_revert does not exist on Polygon Mainnet' : undefined}
            onClick={() => reset.run().then(() => setOpen(false))}
            className="flex min-h-11 w-full items-center gap-2 rounded px-3 text-left text-[15px] text-ink hover:bg-panel disabled:opacity-50"
          >
            <RotateCcw className="size-4 text-crimson" /> {reset.isPending ? 'Resetting…' : 'Reset demo'}
            {IS_MAINNET && <span className="num ml-auto text-[13px] text-dim">fork only</span>}
          </button>
          {demoTrader && (
            <div className="flex items-center justify-between gap-2 border-t border-dashed border-edge px-3 py-2.5 text-[14px] text-dim">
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
    <header className="sticky top-0 z-10 h-[68px] border-b border-ink bg-panel">
      <div className="mx-auto flex h-full max-w-[1320px] items-center gap-8 px-8">
        <Link href="/" className="flex items-center gap-2.5 no-underline">
          <Logo />
          <span className="font-[family-name:var(--font-hero)] text-[28px] leading-none tracking-[-0.5px] text-ink">PolyStrip</span>
        </Link>
        <nav className="flex h-full items-stretch">
          {TABS.map((t) => (
            <Link
              key={t.href}
              href={t.href}
              aria-current={isOn(t.href) ? 'page' : undefined}
              className={cn('num relative flex items-center px-3.5 text-[15px] no-underline transition-colors duration-150', isOn(t.href) ? 'text-ink' : 'text-dim hover:text-ink')}
            >
              {t.label}
              {isOn(t.href) && <span aria-hidden className="split-rule absolute inset-x-3.5 bottom-0 h-[3px]" />}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <span className="num inline-flex h-9 items-center gap-2 rounded-md border border-ink bg-raised px-3 text-[14px] text-ink">
            <span className={cn('size-2.5 rounded-full', MOCK_MODE ? 'animate-pulse-dot bg-crimson' : 'bg-mint ring-2 ring-cyan')} />
            {IS_MAINNET ? CHAIN_LABEL : 'Polygon Fork'}{MOCK_MODE && <span className="text-crimson"> · MOCK</span>}
          </span>
          <WalletButton />
          <span className="num text-[14px] text-dim">
            TVL <Ticker value={tvl} format={usdN} flash="cyan" className="text-ink" />
          </span>
          <Menu />
        </div>
      </div>
    </header>
  );
}
