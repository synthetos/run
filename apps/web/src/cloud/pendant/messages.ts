/** Watch-only run-pendant.v1. See docs/pendant/wire-v1.md for byte layouts and test vectors. */
export type Side = 'pc' | 'phone';

export class ProtocolFault extends Error {
  readonly reason: 'version-mismatch' | 'counter-exhausted';

  constructor(reason: ProtocolFault['reason']) {
    super();
    this.reason = reason;
  }
}

export function checkVersion(record: Uint8Array): void {
  if (record.length === 0) throw new Error();
  if (record[0] !== 1) throw new ProtocolFault('version-mismatch');
}

const STATES = [
  'initializing', 'idle', 'programStop', 'end', 'running', 'held', 'probing', 'homing', 'jogging',
  'softAlarm', 'alarm', 'shutdown', 'panic', 'interlock', 'unknown', 'disconnected', 'stale',
] as const;

export type WatchState = typeof STATES[number];

export type Watch =
  | { readonly kind: 'log'; readonly line: string }
  | { readonly kind: 'status'; readonly state: WatchState; readonly position: readonly [number, number, number] | null;
      readonly progress: number | null };

export type Message = Watch | { readonly kind: 'tick' };

function position(value: unknown): value is [number, number, number] | null {
  return value === null || (Array.isArray(value) && value.length === 3 &&
    [0, 1, 2].every(index => Object.hasOwn(value, index) && Number.isFinite(value[index])));
}

function progress(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && value >= 0 && value <= 100);
}

function status(data: Record<string, unknown>): Watch {
  const { position: xyz, progress: percent } = data;
  const state = STATES.find(item => item === data.state);
  if (!state || !position(xyz) || !progress(percent)) throw new Error();
  return { kind: 'status', state, position: xyz && [xyz[0], xyz[1], xyz[2]], progress: percent };
}

export function parse(value: unknown, sender: Side): Message {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error();
  const data = value as Record<string, unknown>;
  const exact = (...fields: string[]) => Object.keys(data).length === fields.length &&
    fields.every(field => Object.hasOwn(data, field));
  if (data.kind === 'tick' && exact('kind')) return { kind: 'tick' };
  if (sender !== 'pc') throw new Error();
  if (data.kind === 'log' && exact('kind', 'line') && typeof data.line === 'string') return { kind: 'log', line: data.line };
  if (data.kind === 'status' && exact('kind', 'state', 'position', 'progress')) return status(data);
  throw new Error();
}
