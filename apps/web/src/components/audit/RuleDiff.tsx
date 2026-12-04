'use client';

import { useMemo } from 'react';
import type { Edge, Leg } from '@/lib/protocol';
import { isThreshold, wordDiff, type DiffPart } from '@/lib/wordDiff';
import { CopyHex, Details, HudCard, Stamp } from '@/components/hud';

const NEUTRAL = 'var(--color-dim)';
const RED = 'var(--color-crimson)';

function Side({ name, leg, parts }: { name: 'A' | 'B'; leg: Leg; parts: DiffPart[] }) {
  const mark = name === 'A' ? '-' : '+';
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="text-[12px] font-medium text-dim">Market {name}</div>
      <p className="num whitespace-pre-wrap break-words text-[12.5px] leading-[1.7] text-ink/85">
        {parts.map((p, i) => {
          if (p.op !== '=' && p.op !== mark) return null;
          if (p.op === '=') return <span key={i}>{p.value}</span>;
          const strike = isThreshold(p.value);
          const c = strike ? NEUTRAL : RED;
          return (
            <mark
              key={i}
              title={strike ? 'Expected strike difference' : 'Mismatch'}
              style={{ color: strike ? 'var(--color-ink)' : RED, background: `color-mix(in srgb, ${c} ${strike ? 14 : 18}%, transparent)`, outline: `1px solid color-mix(in srgb, ${c} 50%, transparent)`, padding: '0 2px' }}
            >
              {p.value}
            </mark>
          );
        })}
      </p>
      <Details>
        <span className="flex items-center gap-2">question <CopyHex value={leg.questionId} className="text-[11px]" /></span>
        <span className="flex items-center gap-2">adapter <CopyHex value={leg.adapter} className="text-[11px]" /></span>
      </Details>
    </div>
  );
}

export function RuleDiff({ edge, trapClass, primary }: { edge: Edge; trapClass?: string; primary?: boolean }) {
  const parts = useMemo(() => wordDiff(edge.legA.ancillaryData, edge.legB.ancillaryData), [edge.legA.ancillaryData, edge.legB.ancillaryData]);
  return (
    <HudCard
      title="Rule check"
      meta="resolution text from UmaCtfAdapter.questions(questionID)"
      accent={trapClass ? 'crimson' : 'cyan'}
      primary={primary}
      right={
        trapClass ? (
          <Stamp label={`Trap: ${trapClass.replace('_', ' ')}`} accent="crimson" size="sm" />
        ) : (
          <span className="flex items-center gap-3 text-[11px] text-dim">
            <span className="flex items-center gap-1"><span className="size-2" style={{ background: NEUTRAL }} /> strike (expected)</span>
            <span className="flex items-center gap-1"><span className="size-2" style={{ background: RED }} /> mismatch</span>
          </span>
        )
      }
    >
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Side name="A" leg={edge.legA} parts={parts} />
        <Side name="B" leg={edge.legB} parts={parts} />
      </div>
    </HudCard>
  );
}
