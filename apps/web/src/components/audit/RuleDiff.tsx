'use client';

import { useMemo } from 'react';
import type { Edge, Leg } from '@/lib/protocol';
import { isThreshold, wordDiff, type DiffPart } from '@/lib/wordDiff';
import { CopyHex, Details, HudCard, Stamp } from '@/components/hud';

const RED = 'var(--color-crimson)';

function Side({ name, leg, parts }: { name: 'A' | 'B'; leg: Leg; parts: DiffPart[] }) {
  const mark = name === 'A' ? '-' : '+';
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="num text-[14px] text-dim">{name === 'A' ? 'Leg A · implies' : 'Leg B · implied'}</div>
      <p className="num whitespace-pre-wrap break-words text-[16px] leading-[1.7] text-ink">
        {parts.map((p, i) => {
          if (p.op !== '=' && p.op !== mark) return null;
          if (p.op === '=') return <span key={i}>{p.value}</span>;
          const strike = isThreshold(p.value);
          return (
            <mark
              key={i}
              title={strike ? 'Expected strike difference' : 'Mismatch'}
              style={{ color: strike ? 'var(--color-ink)' : RED, background: strike ? '#f1e3c6' : 'var(--color-slash-tint)', textDecoration: strike ? undefined : 'underline wavy', textUnderlineOffset: 4, padding: '0 3px', borderRadius: 2 }}
            >
              {p.value}
            </mark>
          );
        })}
      </p>
      <Details>
        <span className="flex items-center gap-2">question <CopyHex value={leg.questionId} /></span>
        <span className="flex items-center gap-2">adapter <CopyHex value={leg.adapter} link="address" /></span>
      </Details>
    </div>
  );
}

export function RuleDiff({ edge, trapClass, primary }: { edge: Edge; trapClass?: string; primary?: boolean }) {
  const parts = useMemo(() => wordDiff(edge.legA.ancillaryData, edge.legB.ancillaryData), [edge.legA.ancillaryData, edge.legB.ancillaryData]);
  return (
    <HudCard
      title="Rule diff"
      meta="UmaCtfAdapter.questions(questionID)"
      accent={trapClass ? 'crimson' : 'cyan'}
      primary={primary}
      right={
        trapClass ? (
          <Stamp label={`Trap: ${trapClass.replace('_', ' ')}`} accent="crimson" size="sm" />
        ) : (
          <span className="flex items-center gap-4 text-[14px] text-dim">
            <span className="flex items-center gap-1"><span className="size-3 rounded-sm" style={{ background: '#f1e3c6' }} /> Strike (expected)</span>
            <span className="flex items-center gap-1"><span className="size-3 rounded-sm" style={{ background: 'var(--color-slash-tint)', outline: '1px solid var(--color-crimson)' }} /> Mismatch</span>
          </span>
        )
      }
    >
      <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
        <Side name="A" leg={edge.legA} parts={parts} />
        <Side name="B" leg={edge.legB} parts={parts} />
      </div>
    </HudCard>
  );
}
