import type { Hex } from 'viem';
import { MOCK, body, handle, mockResponse, mainnetForbidden } from '@/lib/server/demo';
import { runHunterAudit } from '@/lib/server/forkActions';

export const runtime = 'nodejs';

/** Hunter challenge → ruling → slash. Fork mode returns the witness JSON in `data.witness`. */
export async function POST(req: Request) {
  const forbidden = mainnetForbidden('hunter-audit');
  if (forbidden) return forbidden;
  const { edgeId } = await body<{ edgeId?: string }>(req);
  if (!edgeId) return Response.json({ error: 'edgeId required' }, { status: 400 });
  return handle(() =>
    MOCK ? mockResponse(['challengeEdge', 'submitRuling', 'slashBond']) : runHunterAudit(edgeId as Hex),
  );
}
