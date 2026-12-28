import { REQUEST_KINDS, refusal, type MachineReply } from './rpc.ts';

/** Preserve the single reply turn. A failed subscription owns no stream. */
export function sendReply(result: Promise<MachineReply>, port: MessagePort, request: unknown): void {
  function refuse(): void {
    const kind = REQUEST_KINDS.find(k => k === (request as { kind?: unknown } | null)?.kind);
    try {
      port.postMessage(refusal(kind ?? 'invalid', 'unavailable', 'The worker could not complete the request.'));
    } catch {
      // A broken channel cannot carry even the plain refusal.
    } finally {
      port.close();
    }
  }
  void result.then(answer => {
    try {
      port.postMessage(answer);
    } catch {
      return refuse();
    }
    if (!(answer.ok && answer.kind === 'subscribe')) port.close();
  }, refuse);
}
