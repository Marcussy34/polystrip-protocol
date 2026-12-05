'use client';

import { usdN, toNum } from '@/lib/format';
import { useP } from '@/hooks/useProtocol';
import type { AgentInfo } from '@/lib/protocol';
import { HudCard, TerminalLog, Ticker, type Accent } from '@/components/hud';

const ROLE: Record<AgentInfo['role'], { name: string; job: string; accent: Accent; stat: string; value: (a: AgentInfo) => number; fmt: (n: number) => string; gain?: boolean }> = {
  discovery: { name: 'Discovery', job: 'proposes pairs', accent: 'amber', stat: 'Bonds staked', value: (a) => toNum(a.bondsStaked), fmt: usdN },
  hunter: { name: 'Hunter', job: 'audits fine print', accent: 'emerald', stat: 'Bounties won', value: (a) => toNum(a.earned), fmt: (n) => (n > 0 ? `+${usdN(n)}` : usdN(n)), gain: true },
  solver: { name: 'Solver', job: 'fills gasless exits', accent: 'cyan', stat: 'Intents filled', value: (a) => a.intentsFilled, fmt: (n) => n.toFixed(0) },
};

/** Right rail: three agent rows + the live event log on an ink block. */
export function AgentFeed({ className }: { className?: string }) {
  const { data: agents = [] } = useP(['agents'], (p) => p.getAgents());
  const { data: events = [] } = useP(['events'], (p) => p.getEvents());
  const { data: edges = [] } = useP(['edges'], (p) => p.listEdges());
  return (
    <HudCard title="Agent feed" className={className} bodyClassName="flex h-full min-h-0 flex-col p-0">
      <ul className="flex flex-col">
        {agents.map((a) => {
          const r = ROLE[a.role];
          return (
            <li key={a.role} className="flex items-center justify-between gap-4 border-b border-dashed border-edge px-5 py-3.5">
              <div>
                <div className="text-[16px] font-semibold text-ink">{r.name}</div>
                <div className="text-[14px] text-dim">{r.job}</div>
              </div>
              <div className="text-right">
                <div className="num text-[14px] text-dim">{r.stat}</div>
                <Ticker value={r.value(a)} format={r.fmt} flash={r.accent} className={`text-[20px] font-medium ${r.gain && r.value(a) > 0 ? 'text-emerald' : 'text-ink'}`} />
              </div>
            </li>
          );
        })}
      </ul>
      <div className="num px-5 pb-2 pt-3.5 text-[14px] text-dim">Event log</div>
      <TerminalLog events={events} edges={edges} max={80} className="mx-5 mb-5 min-h-[200px] flex-1" />
    </HudCard>
  );
}
