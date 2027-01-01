import type { PendingRead } from '../types.ts';
import type { ReducerDeps } from './deps.ts';
import type { Tx } from './transaction.ts';

/**
 * `jobFlag` is noted as its line is queued. When a stop drops lines that were never written, the board still has what
 * it had before the first of them: off before a start or a Resume, on before the flag goes off. The job's own code is
 * reached through the workspace features: the update page loads this file too.
 */
export function flagUnsent(t: Tx, dropped: readonly PendingRead[], { features }: ReducerDeps): void {
  const first = dropped.find((q) => q.purpose === 'jobRuntime' && q.line?.startsWith('{"rt":{"job":'));
  if (first !== undefined && t.s.job !== null) features.patchJob?.(t, { jobFlag: first.line === '{"rt":{"job":0}}' ? 1 : 0 });
}
