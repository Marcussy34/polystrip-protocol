import 'server-only';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { NextResponse } from 'next/server';
import { mockHash } from '@/lib/protocol/mockHash';
import type { DemoResponse, TxRef } from '@/lib/protocol/types';

const exec = promisify(execFile);
export const MOCK = process.env.NEXT_PUBLIC_MOCK_MODE !== 'false';
export const IS_MAINNET = process.env.NEXT_PUBLIC_CHAIN_ID === '137';

/**
 * Chain 137 policy: the hosted app holds NO private keys. Every /api/demo/* route returns 403.
 * Fork-only actions (reset, forced resolve, crash, clean-edge warp) cannot exist on mainnet, and the
 * agents (Discovery, Hunter, Solver, keeper) run as local CLIs with their own env keys.
 */
export function mainnetForbidden(route: string) {
  if (!IS_MAINNET) return null;
  return NextResponse.json(
    {
      error: `/api/demo/${route} is disabled on Polygon Mainnet (137): the hosted app holds no private keys. ` +
        'Run the agents as local CLIs (pnpm --filter @polystrip/agents ...); trader actions sign in your wallet.',
    },
    { status: 403 },
  );
}
const RPC = process.env.RPC_URL ?? 'http://127.0.0.1:8545';
const ROOT = path.resolve(process.cwd(), process.env.REPO_ROOT ?? '../..');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Mock: scripted response after a realistic 1–3 s delay. Every hash is prefixed `mock:`. */
export async function mockResponse(labels: string[], data?: Record<string, unknown>): Promise<DemoResponse> {
  await sleep(1000 + Math.random() * 2000);
  return { mode: 'mock', txs: labels.map((label, i) => ({ label, hash: mockHash(label), block: 98_393_650 + i })), data };
}

/**
 * Fork: run a CLI owned by the agents owner. Contract: the CLI prints one JSON line
 * `{"txs":[{"label","hash","block"}], "data":{…}}` as its last stdout line.
 * Server-only env (agent/signer keys) is passed through; nothing here reaches the client bundle.
 */
export async function runCli(cmd: string, args: string[]): Promise<DemoResponse> {
  const { stdout } = await exec(cmd, args, { cwd: ROOT, env: { ...process.env, RPC_URL: RPC }, timeout: 180_000, maxBuffer: 8 * 1024 * 1024 });
  const last = stdout.trim().split('\n').pop() ?? '{}';
  const parsed = JSON.parse(last) as { txs?: TxRef[]; data?: Record<string, unknown> };
  return { mode: 'fork', txs: parsed.txs ?? [], data: parsed.data };
}

export async function rpc<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
  const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const json = (await res.json()) as { result?: T; error?: { message: string } };
  if (json.error) throw new Error(json.error.message);
  return json.result as T;
}

export async function body<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    return {} as T;
  }
}

export async function handle(fn: () => Promise<DemoResponse>) {
  try {
    return NextResponse.json(await fn());
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
