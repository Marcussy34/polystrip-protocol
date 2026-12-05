import type { Hex } from 'viem';
import { MOCK, body, handle, mockResponse, mainnetForbidden } from '@/lib/server/demo';
import { runForkResolve } from '@/lib/server/forkActions';

export const runtime = 'nodejs';

/** { edgeId, leg: 'A'|'B', payouts: [1,0] | [0,1] | [1,1] } — impersonates UmaCtfAdapter on Anvil. */
export async function POST(req: Request) {
  const forbidden = mainnetForbidden('resolve');
  if (forbidden) return forbidden;
  const { edgeId, leg, payouts } = await body<{ edgeId?: string; leg?: 'A' | 'B'; payouts?: [number, number] }>(req);
  const ok = (p: unknown): p is [number, number] =>
    Array.isArray(p) && p.length === 2 && p.every((x) => x === 0 || x === 1) && (p[0] === 1 || p[1] === 1);
  if (!edgeId || (leg !== 'A' && leg !== 'B') || !ok(payouts)) {
    return Response.json({ error: 'expected { edgeId, leg, payouts: [1,0]|[0,1]|[1,1] }' }, { status: 400 });
  }
  return handle(() =>
    MOCK ? mockResponse([`reportPayouts ${leg} [${payouts.join(',')}]`]) : runForkResolve(edgeId as Hex, leg, payouts),
  );
}
