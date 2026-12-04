import type { Edge } from './protocol/types';

const RE = /price of (\w+) be above (\$[\d,]+) on ([A-Z][a-z]+) (\d{1,2})/;
const TICKER: Record<string, string> = { Ethereum: 'ETH', Bitcoin: 'BTC', Solana: 'SOL' };

interface LegInfo { asset: string; strike: string; date: string }

export function legInfo(text: string): LegInfo | null {
  const m = text.match(RE);
  if (!m) return null;
  return { asset: TICKER[m[1]] ?? m[1].toUpperCase(), strike: m[2], date: `${m[3].slice(0, 3)} ${m[4]}` };
}

/** Names derived from the legs' resolution text. Dates are added only when the legs' dates differ. */
export function pairNames(aText: string, bText: string) {
  const a = legInfo(aText);
  const b = legInfo(bText);
  if (!a || !b) return null;
  const dated = a.date !== b.date;
  const on = (x: LegInfo) => (dated ? ` (${x.date})` : '');
  const bare = (x: LegInfo) => x.strike.replace(/[$,]/g, '');
  return {
    label: `${a.asset} > ${a.strike}${on(a)} ⇒ ${b.asset} > ${b.strike}${on(b)}`,
    plain: dated
      ? `If ${a.asset} ends above ${a.strike} on ${a.date}, it also ends above ${b.strike} on ${b.date}`
      : `If ${a.asset} ends above ${a.strike}, it also ends above ${b.strike}`,
    tag: `${a.asset} ${bare(a)}${on(a)}⇒${bare(b)}${on(b)}`,
  };
}

/** Short name for logs, e.g. "ETH 1800⇒1600" or "ETH 1800 (Dec 7)⇒1600 (Dec 6)". */
export const edgeTag = (e: Pick<Edge, 'legA' | 'legB' | 'label'>) => pairNames(e.legA.ancillaryData, e.legB.ancillaryData)?.tag ?? e.label;
