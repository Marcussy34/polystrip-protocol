import { pairs, pct, usd } from './format';
import { edgeTag } from './pairName';
import type { Edge, ProtocolEvent } from './protocol/types';

export type Tone = 'cyan' | 'emerald' | 'violet' | 'crimson' | 'amber';

/** Event args are raw 6-dp integer strings in both mock and fork mode. */
const big = (v?: string) => {
  try {
    return BigInt(v ?? '0');
  } catch {
    return 0n;
  }
};
const outcome = (p?: string) => (p === '[1,0]' ? 'YES' : p === '[0,1]' ? 'NO' : p === '[1,1]' ? '50/50' : (p ?? ''));

/** Friendly one-line description. Returns null for events that duplicate another line. */
export function describeEvent(e: ProtocolEvent, edges: Edge[]): { text: string; tone: Tone } | null {
  const a = e.args;
  const edge = edges.find((x) => x.id.toLowerCase() === a.edgeId?.toLowerCase());
  const tag = edge ? edgeTag(edge) : 'a pair';
  switch (e.name) {
    case 'EdgeProposed': return { text: `Discovery proposed ${tag} with a ${usd(big(a.bond))} bond`, tone: 'amber' };
    case 'EdgeChallenged': return { text: `Hunter challenged ${tag}`, tone: 'violet' };
    case 'EdgeRejected': return { text: `${tag} rejected · ${usd(big(a.slashed))} bond paid to Hunter`, tone: 'crimson' };
    case 'EdgeActivated': return { text: `${tag} is live · capacity ${usd(big(a.maxCapacityUsdc))}`, tone: 'emerald' };
    case 'EdgeFrozen': return { text: `${tag} frozen`, tone: 'amber' };
    case 'Stripped': return { text: `Trader stripped ${pairs(big(a.amount))} of ${tag} for ${usd(big(a.advance))}`, tone: 'cyan' };
    case 'Recombined': return { text: `Trader recombined ${pairs(big(a.amount))} of ${tag}`, tone: 'cyan' };
    case 'fillUnwind': return { text: `Solver bought ${pairs(big(a.spread))} of ${tag} for ${usd(big(a.usdcOut))} · trader paid no gas`, tone: 'emerald' };
    case 'ConditionResolution': return { text: `Market ${a.leg} of ${tag} resolved ${outcome(a.payouts)}`, tone: 'cyan' };
    case 'Settled': {
      const loss = big(a.juniorShortfall);
      return { text: `${tag} settled · paid out ${usd(big(a.realized))}${loss > 0n ? `, junior absorbed ${usd(loss)}` : ''}`, tone: 'emerald' };
    }
    case 'EdgeSettled': return null;
    case 'SpreadClaimed': return { text: `Trader claimed ${usd(big(a.amount))} from ${tag}`, tone: 'emerald' };
    case 'EarlySwept': return { text: `Vault swept ${pairs(big(a.amount))} of ${tag} early`, tone: 'cyan' };
    case 'PriceSet': return { text: `Lender's price oracle dropped ${a.dropPct}%`, tone: 'amber' };
    case 'Liquidated': return { text: `Lender position liquidated at ${pct(big(a.ltvBps))} loan-to-value`, tone: 'crimson' };
    default: return { text: e.name, tone: 'cyan' };
  }
}
