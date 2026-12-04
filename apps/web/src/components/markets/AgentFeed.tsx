'use client';

import { usdN, toNum } from '@/lib/format';
import { useP } from '@/hooks/useProtocol';
import type { AgentInfo } from '@/lib/protocol';
import { HudCard, TerminalLog, Ticker, accentVar, type Accent } from '@/components/hud';

const ROLE: Record<AgentInfo['role'], { name: string; job: string; accent: Accent; stat: string; value: (a: AgentInfo) => number; fmt: (n: number) => string }> = {
  discovery: { name: 'Discovery', job: 'proposes pairs', accent: 'amber', stat: 'Bonds staked', value: (a) => toNum(a.bondsStaked), fmt: usdN },
  hunter: { name: 'Hunter', job: 'audits fine print', accent: 'violet', stat: 'Bounties won', value: (a) => toNum(a.earned), fmt: usdN },
  solver: { name: 'Solver', job: 'fills gasless exits', accent: 'cyan', stat: 'Intents filled', value: (a) => a.intentsFilled, fmt: (n) => n.toFixed(0) },
};

/** Right rail: three compact agent rows + the live event log. */
export function AgentFeed({ className }: { className?: string }) {
  const { data: agents = [] } = useP(['agents'], (p) => p.getAgents());
  const { data: events = [] } = useP(['events'], (p) => p.getEvents());
  const { data: edges = [] } = useP(['edges'], (p) => p.listEdges());
  return (
    <HudCard title="Agent feed" meta="live" className={className} bodyClassName="flex h-full flex-col gap-3 p-0">
      <ul className="flex flex-col">
        {agents.map((a) => {
          const r = ROLE[a.role];
          return (
            <li key={a.role} className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-4 py-2.5">
              <div className="flex items-center gap-2.5">
                <span className="size-2 rounded-full" style={{ background: accentVar(r.accent) }} />
                <div>
                  <div className="text-[13px] font-semibold text-ink">{r.name}</div>
                  <div className="text-[11px] text-dim">{r.job}</div>
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10.5px] text-dim">{r.stat}</div>
                <Ticker value={r.value(a)} format={r.fmt} flash={r.accent} className="text-[14px] text-ink" />
              </div>
            </li>
          );
        })}
      </ul>
      <div className="px-4 text-[11px] font-medium text-dim">Event log</div>
      <TerminalLog events={events} edges={edges} max={80} className="mx-4 mb-4 min-h-0 flex-1 border-white/[0.06] text-[11.5px]" />
    </HudCard>
  );
}
