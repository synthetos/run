import { REQUEST_KINDS, refusal, type MachineReply } from './rpc.ts';

/** Preserve the single reply turn. A failed subscription owns no stream. */
export function sendReply(result: Promise<MachineReply>, port: MessagePort, request: unknown): void {
  void result.then(answer => {
    port.postMessage(answer);
    if (!(answer.ok && answer.kind === 'subscribe')) port.close();
  }, () => {
    const kind = REQUEST_KINDS.find(k => k === (request as { kind?: unknown } | null)?.kind);
    port.postMessage(refusal(kind ?? 'invalid', 'unavailable', 'The worker could not complete the request.'));
    port.close();
  });
}
