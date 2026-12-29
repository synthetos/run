/**
 * The page side's calls into the machine worker (live/mount.ts). Each helper answers the same way the
 * inline closures did: no worker means "not running", no answer means "did not answer", and a refusal
 * passes the worker's own message through. Nothing here decides anything; the worker's session does.
 */
import { callMachineWorker, type WorkerLike } from '../machine-worker/client.ts';
import { RPC_VERSION, type FlashCommand, type JobCommand, type MotionCommand } from '../machine-worker/rpc.ts';

export const UNAVAILABLE = { ok: false as const, message: 'The machine worker is not running in this browser.' };
export const NO_ANSWER = 'The machine worker did not answer.';

/** The timer pair the backup, apply and console readers take. */
export const TIMERS = {
  setTimeout: (fn: () => void, ms: number): unknown => setTimeout(fn, ms),
  clearTimeout: (handle: unknown): void => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export type ReadReply = Awaited<ReturnType<typeof callMachineWorker>> | typeof UNAVAILABLE;
export type Read = (tokens: readonly string[]) => Promise<ReadReply>;

/** One allowlisted read through the worker's `read`. */
export function workerRead(worker: WorkerLike | null): Read {
  return (tokens) => (worker === null ? Promise.resolve(UNAVAILABLE) : callMachineWorker(worker, { v: RPC_VERSION, kind: 'read', tokens }));
}

type Command =
  | { readonly kind: 'intent'; readonly intent: 'ackFault' }
  | { readonly kind: 'motion'; readonly command: MotionCommand }
  | { readonly kind: 'job'; readonly command: JobCommand }
  | { readonly kind: 'flash'; readonly command: FlashCommand };

/** One motion, job or flash command. Resolves with the refusal reason, or null when the session accepted it. */
export async function sendCommand(worker: WorkerLike | null, command: Command): Promise<string | null> {
  if (worker === null) return UNAVAILABLE.message;
  const reply = await callMachineWorker(worker, { v: RPC_VERSION, ...command }).catch(() => null);
  if (reply === null) return NO_ANSWER;
  return reply.ok ? null : reply.message;
}
