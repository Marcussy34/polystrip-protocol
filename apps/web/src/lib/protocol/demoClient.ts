import type { Hex } from 'viem';
import type { DemoResponse } from './types';

/** Client side of /api/demo/* — identical in mock and fork mode. */
async function post(route: string, body?: unknown): Promise<DemoResponse> {
  const res = await fetch(`/api/demo/${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const json = (await res.json()) as DemoResponse & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `${route} failed (${res.status})`);
  return json;
}

export const demoApi = {
  carelessProposal: () => post('careless-proposal'),
  hunterAudit: (edgeId: Hex) => post('hunter-audit', { edgeId }),
  cleanEdge: (pairId: string) => post('clean-edge', { pairId }),
  resolve: (edgeId: Hex, leg: 'A' | 'B', payouts: [number, number]) => post('resolve', { edgeId, leg, payouts }),
  settle: (edgeId: Hex) => post('settle', { edgeId }),
  crash: (pct: number) => post('crash', { pct }),
  reset: () => post('reset'),
};
