import { PAIRED_LIFETIME_MS, PENDANT_WINDOW_SECONDS } from './pendantLimits.ts';
import type { PendantNamespace } from './pendantRoute.ts';
import type { RoomState } from './pendantSockets.ts';

type Lease = { room: string; lease: string };
type Call = Lease & { op: 'pc' | 'phone' | 'release' };
export type Ledger = { pc: number[]; phone: number[]; rooms: (Lease & { until: number })[] };
const WINDOW = PENDANT_WINDOW_SECONDS * 1000;
const KEY = 'session-account';

// Only a room with a live PC can request a phone opening. Knocks never enter this ledger.
export function accountDecision(data: Ledger, call: Call, now: number): number {
  const { op, room, lease } = call;
  data.rooms = data.rooms.filter(r => r.until > now);
  const current = data.rooms.find(r => r.room === room);
  if (op === 'release') {
    if (current?.lease === lease) data.rooms = data.rooms.filter(r => r !== current);
    return 204;
  }
  data[op] = data[op].filter(at => now - at < WINDOW);
  if (data[op].length >= 160) return 429;
  if (op === 'phone' && current?.lease !== lease) return 403;
  if (op === 'pc' && !current && data.rooms.length >= 8) return 429;
  data[op].push(now);
  if (op === 'pc') {
    data.rooms = data.rooms.filter(r => r !== current);
    data.rooms.push({ room, lease, until: now + PAIRED_LIFETIME_MS });
  }
  return 204;
}

async function read(state: RoomState): Promise<Ledger> {
  return (await state.storage.get(KEY) as Ledger | undefined) ?? { pc: [], phone: [], rooms: [] };
}

async function vacant(rooms: PendantNamespace, { room, lease }: Lease) {
  try {
    const stub = rooms.get(rooms.idFromName('v2:s:' + room));
    const result = await stub.fetch(new Request('https://room.invalid/lease'));
    return result.status === 410 ? lease : null;
  } catch {
    // A missing answer is not proof the room has lost its sockets.
    return null;
  }
}

// Probe only at capacity. Other admissions may run during the probes, so
// re-read under the storage input gate and compare each original lease ID.
export async function updateLedger(state: RoomState, request: Request, now: number, rooms?: PendantNamespace): Promise<Response> {
  const op = request.headers.get('x-operation');
  const room = request.headers.get('x-room');
  const lease = request.headers.get('x-lease');
  if ((op !== 'pc' && op !== 'phone' && op !== 'release') || !room || !lease) {
    return new Response(null, { status: 400 });
  }
  let data = await read(state);
  if (rooms && op === 'pc' && data.rooms.length >= 8 && !data.rooms.some(r => r.room === room)
      && data.pc.filter(at => now - at < WINDOW).length < 160) {
    const dead = new Set(await Promise.all(data.rooms.map(r => vacant(rooms, r))));
    data = await read(state);
    data.rooms = data.rooms.filter(r => !dead.has(r.lease));
  }
  const status = accountDecision(data, { op, room, lease }, now);
  if (status === 204) {
    await state.storage.put(KEY, data);
    await state.storage.setAlarm(now + PAIRED_LIFETIME_MS);
  }
  return new Response(null, { status });
}

export async function expireLedger(state: RoomState, now: number): Promise<boolean> {
  const data = await state.storage.get(KEY) as Ledger | undefined;
  if (!data) return false;
  const until = Math.max(...data.rooms.map(r => r.until), ...data.pc.map(t => t + WINDOW), ...data.phone.map(t => t + WINDOW));
  if (until > now) await state.storage.setAlarm(until);
  else await state.storage.delete(KEY);
  return true;
}

export async function accountCall(rooms: PendantNamespace, account: string, call: Call): Promise<number> {
  const stub = rooms.get(rooms.idFromName('session-account:' + account));
  const headers = { 'x-operation': call.op, 'x-room': call.room, 'x-lease': call.lease };
  const response = await stub.fetch(new Request('https://room.invalid/account', { headers }));
  return response.status;
}
