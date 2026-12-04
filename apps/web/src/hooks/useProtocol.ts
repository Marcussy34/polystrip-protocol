'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAccount } from 'wagmi';
import { getProtocol, type Protocol } from '@/lib/protocol';
import { FORK_CHAIN_ID } from '@/lib/chain';

/** Read through protocol.ts. Re-fetches whenever the protocol notifies (mock store change / new block). */
export function useP<T>(key: unknown[], fn: (p: Protocol) => Promise<T>, enabled = true) {
  return useQuery({ queryKey: ['p', ...key], queryFn: () => fn(getProtocol()), enabled });
}

export function useProtocolSync() {
  const qc = useQueryClient();
  useEffect(() => getProtocol().subscribe(() => qc.invalidateQueries({ queryKey: ['p'] })), [qc]);
}

/** Write through protocol.ts. Blocked by the wrong-network guard. */
export function useAction<A extends unknown[], R>(fn: (p: Protocol, ...args: A) => Promise<R>) {
  const qc = useQueryClient();
  const guard = useWriteGuard();
  const m = useMutation({
    mutationFn: (args: A) => {
      if (guard.blocked) throw new Error('Wrong network: switch to Polygon Fork (Local)');
      return fn(getProtocol(), ...args);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['p'] }),
  });
  // Errors surface via `.error`; run() resolves undefined instead of rejecting.
  return { ...m, run: (...args: A): Promise<R | undefined> => m.mutateAsync(args).catch(() => undefined), blocked: guard.blocked };
}

/** External wallet on any chain but 31337 → every write disabled (handoff §3). */
export function useWriteGuard() {
  const { isConnected, chainId } = useAccount();
  return { blocked: isConnected && chainId !== FORK_CHAIN_ID, chainId };
}

/** Chain clock (block timestamp), ticking at 1 Hz between refetches. */
export function useChainNow() {
  const { data } = useP(['params'], (p) => p.params());
  const [wall, setWall] = useState(() => Date.now());
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    if (data) setOffset(Number(data.now) - Math.floor(Date.now() / 1000));
  }, [data]);
  useEffect(() => {
    const t = setInterval(() => setWall(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return Math.floor(wall / 1000) + offset;
}
