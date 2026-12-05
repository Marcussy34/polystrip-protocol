'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAccount, useSwitchChain } from 'wagmi';
import { getProtocol, type Protocol } from '@/lib/protocol';
import { CHAIN_ID, CHAIN_LABEL, IS_MAINNET } from '@/lib/chain';

/** Read through protocol.ts. Re-fetches whenever the protocol notifies (mock store change / new block). */
export function useP<T>(key: unknown[], fn: (p: Protocol) => Promise<T>, enabled = true) {
  return useQuery({ queryKey: ['p', ...key], queryFn: () => fn(getProtocol()), enabled });
}

export function useProtocolSync() {
  const qc = useQueryClient();
  const { address } = useAccount();
  useEffect(() => getProtocol().subscribe(() => qc.invalidateQueries({ queryKey: ['p'] })), [qc]);
  // Mainnet: the trader is the connected wallet, so balances change when the account does.
  useEffect(() => {
    if (IS_MAINNET) qc.invalidateQueries({ queryKey: ['p'] });
  }, [qc, address]);
}

/** Write through protocol.ts. Blocked by the wrong-network guard. */
export function useAction<A extends unknown[], R>(fn: (p: Protocol, ...args: A) => Promise<R>) {
  const qc = useQueryClient();
  const guard = useWriteGuard();
  const m = useMutation({
    mutationFn: (args: A) => {
      if (guard.blocked) throw new Error(guard.reason ?? `Wrong network: switch to ${CHAIN_LABEL}`);
      return fn(getProtocol(), ...args);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['p'] }),
  });
  // Errors surface via `.error`; run() resolves undefined instead of rejecting.
  return { ...m, run: (...args: A): Promise<R | undefined> => m.mutateAsync(args).catch(() => undefined), blocked: guard.blocked };
}

/**
 * Write guard.
 *   fork (31337): writes use the demo key; an external wallet on any other chain blocks writes (handoff §3).
 *   mainnet (137): writes require a connected wallet on chain 137.
 * `switchToChain` asks the wallet to switch to the selected chain.
 */
export function useWriteGuard() {
  const { isConnected, chainId } = useAccount();
  const { switchChain, isPending: switching } = useSwitchChain();
  const wrongChain = isConnected && chainId !== CHAIN_ID;
  const notConnected = IS_MAINNET && !isConnected;
  const reason = notConnected
    ? `Connect a wallet on ${CHAIN_LABEL} to sign`
    : wrongChain
      ? `Wrong network: switch your wallet to ${CHAIN_LABEL}`
      : undefined;
  return {
    blocked: notConnected || wrongChain,
    wrongChain,
    notConnected,
    reason,
    chainId,
    switching,
    switchToChain: () => switchChain({ chainId: CHAIN_ID }),
  };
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
