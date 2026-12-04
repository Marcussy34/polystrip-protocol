'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { hhmmss } from '@/lib/format';
import { describeEvent, type Tone } from '@/lib/eventText';
import type { Edge, ProtocolEvent } from '@/lib/protocol';

interface LineData { key: string; block: number; ts: number; text: string; tone: Tone }

function Line({ l, typed }: { l: LineData; typed: boolean }) {
  const [n, setN] = useState(typed ? 0 : l.text.length);
  useEffect(() => {
    if (n >= l.text.length) return;
    const t = setTimeout(() => setN((x) => Math.min(l.text.length, x + 3)), 12);
    return () => clearTimeout(t);
  }, [n, l.text.length]);
  return (
    <div className="animate-line-in whitespace-normal leading-[1.55] [overflow-wrap:normal] [word-break:normal]" title={`block ${l.block.toLocaleString('en-US')}`}>
      <span className="text-dim">{hhmmss(l.ts)}</span> <span style={{ color: `var(--color-${l.tone})` }}>{l.text.slice(0, n)}</span>
      {n < l.text.length && <span className="ml-px inline-block h-3 w-1.5 translate-y-0.5 bg-cyan" />}
    </div>
  );
}

/** Chronological, friendly event lines. Lines break only at spaces; new lines type in. */
export function TerminalLog({ events, edges, className, max = 200 }: { events: ProtocolEvent[]; edges: Edge[]; className?: string; max?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const seen = useRef<Set<string> | null>(null);
  const lines = useMemo(() => {
    const out: LineData[] = [];
    [...events]
      .sort((a, b) => a.block - b.block || a.ts - b.ts)
      .forEach((e, i) => {
        const d = describeEvent(e, edges);
        if (d) out.push({ key: `${e.block}-${e.name}-${i}`, block: e.block, ts: e.ts, ...d });
      });
    return out.slice(-max);
  }, [events, edges, max]);

  const fresh = seen.current;
  useEffect(() => {
    seen.current = new Set(lines.map((l) => l.key));
    box.current?.scrollTo({ top: box.current.scrollHeight, behavior: 'smooth' });
  }, [lines]);

  return (
    <div ref={box} className={cn('num overflow-y-auto border border-edge bg-black/80 p-3 text-[12px] backdrop-blur-md', className)}>
      {lines.length === 0 && <div className="text-dim">Waiting for events…</div>}
      {lines.map((l) => (
        <Line key={l.key} l={l} typed={fresh !== null && !fresh.has(l.key)} />
      ))}
    </div>
  );
}
