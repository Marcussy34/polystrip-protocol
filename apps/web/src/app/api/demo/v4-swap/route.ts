import { MOCK, body, handle, mockResponse, mainnetForbidden } from '@/lib/server/demo';
import { runV4Swap } from '@/lib/server/forkActions';

export const runtime = 'nodejs';

/** Executes a live sPolyUSDC -> USDC.e swap on Polygon's Uniswap v4 PoolManager through UtilizationFeeHook. */
export async function POST(req: Request) {
  const forbidden = mainnetForbidden('v4-swap');
  if (forbidden) return forbidden;
  const { amountUsdc } = await body<{ amountUsdc?: string }>(req);
  const amt = BigInt(amountUsdc ?? '2000000');
  return handle(() => (MOCK ? mockResponse(['v4 swap (sPolyUSDC → USDC.e)']) : runV4Swap(amt)));
}
