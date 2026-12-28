/** Hydration does not diff inert, so mirror the root lock in an effect as well. */
import type { RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { applyLock, lockProps, type GateKind } from './gateState.ts';

export function useShellLock(kind: GateKind): { readonly ref: RefObject<HTMLDivElement | null>; readonly lock: { readonly inert?: true } } {
  const lock = lockProps(kind);
  const locked = lock.inert === true;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    applyLock(ref.current, locked);
  }, [locked]);
  return { ref, lock };
}
