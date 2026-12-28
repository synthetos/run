import type { MachineRequest, RPC_VERSION } from './rpc.ts';

export function parseTranscript(data: object, keys: string, v: typeof RPC_VERSION): MachineRequest | null {
  const { report } = data as Record<string, unknown>;
  if (keys !== 'kind,report,v' || !reportCursor(report)) return null;
  return Object.freeze({ v, kind: 'transcript', report });
}

function reportCursor(value: unknown): value is 'count' | number {
  return value === 'count' || (typeof value === 'number' && Number.isSafeInteger(value) && value > 0);
}
