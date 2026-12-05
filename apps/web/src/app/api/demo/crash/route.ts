import { MOCK, body, handle, mockResponse, mainnetForbidden } from '@/lib/server/demo';
import { runFlashCrash } from '@/lib/server/forkActions';

export const runtime = 'nodejs';

/** { pct: 45 } — set the MockLendingVault price, then liquidate when LTV >= 77%. */
export async function POST(req: Request) {
  const forbidden = mainnetForbidden('crash');
  if (forbidden) return forbidden;
  const { pct } = await body<{ pct?: number }>(req);
  if (typeof pct !== 'number' || pct <= 0 || pct >= 100) {
    return Response.json({ error: 'pct must be in (0,100)' }, { status: 400 });
  }
  return handle(() => (MOCK ? mockResponse(['setPrice', 'liquidate']) : runFlashCrash(pct)));
}
