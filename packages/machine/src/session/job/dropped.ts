/**
 * The job layer's part of a dropped line (reducers/dropQueue.ts). Load file and Start own the reads and lines they
 * queued: when one was never written, the press ends there and the job is not left loading, checking or preparing.
 */
import type { PendingRead } from '../types.ts';
import { unanswered } from '../unanswered.ts';
import type { JobLayerTx } from './contract.ts';
import { lineModeFailed } from './lineMode.ts';
import { abandonLoad } from './load.ts';
import { onJobRuntimeAnswer } from './runtime.ts';

export function onJobDropped(t: JobLayerTx, dropped: readonly PendingRead[], missed: PendingRead, at: number): void {
  const why = `the controller did not answer ${unanswered(missed)} in time`;
  if (dropped.some((q) => q.purpose === 'jobPrep' || q.intent === 'jobModes')) abandonLoad(t, at, why);
  if (dropped.some((q) => q.purpose === 'lineMode')) lineModeFailed(t, at, why);
  // The job runs without them, and says so, as when the board does not take one.
  for (const line of dropped) if (line.purpose === 'jobRuntime') onJobRuntimeAnswer(t, line, null, at);
}
