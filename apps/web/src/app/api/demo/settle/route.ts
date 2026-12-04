import type { Hex } from 'viem';
import { MOCK, body, handle, mockResponse } from '@/lib/server/demo';
import { runKeeperSettle } from '@/lib/server/forkActions';

export const runtime = 'nodejs';

/** Keeper calls settleEdge. */
export async function POST(req: Request) {
  const { edgeId } = await body<{ edgeId?: string }>(req);
  if (!edgeId) return Response.json({ error: 'edgeId required' }, { status: 400 });
  return handle(() => (MOCK ? mockResponse(['settleEdge']) : runKeeperSettle(edgeId as Hex)));
}
