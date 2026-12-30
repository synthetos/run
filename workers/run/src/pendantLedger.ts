import { PAIRED_LIFETIME_MS, PENDANT_WINDOW_SECONDS } from './pendantLimits.ts';
import type { PendantNamespace } from './pendantRoute.ts';
import type { RoomState } from './pendantSockets.ts';

type Lease = { room: string; lease: string };
type Call = Lease & { op: 'pc' | 'phone' | 'release' | 'cancel-join'; expiresAt?: number | undefined };
export type Ledger = { pc: number[]; phone: { at: number; lease: string }[]; rooms: (Lease & { until: number })[] };
const WINDOW = PENDANT_WINDOW_SECONDS * 1000;
const KEY = 'session-account';

function join(data: Ledger, call: Call, now: number) {
  const { room, lease } = call;
  const current = data.rooms.find(r => r.room === room);
  if (current && current.lease !== lease) return 409;
  if (data.phone.length >= 160) return 429;
  // Only the room object can attest to a live PC after a probe timeout.
  // Restore its original deadline without spending another PC opening.
  if (!current) {
    const until = call.expiresAt ?? 0;
    if (!Number.isSafeInteger(until) || until <= now || until > now + PAIRED_LIFETIME_MS) return 409;
    data.rooms.push({ room, lease, until });
  }
  data.phone.push({ at: now, lease });
  return 204;
}

// Only a room with a live PC can request a phone opening. Knocks never enter this ledger.
export function accountDecision(data: Ledger, call: Call, now: number): number {
  const { op, room, lease } = call;
  data.rooms = data.rooms.filter(r => r.until > now);
  const current = data.rooms.find(r => r.room === room);
  // cancel-join means the PC disappeared or expired while charging the join.
  // Its close notification may already have arrived before re-adoption.
  if (op === 'release' || op === 'cancel-join') {
    if (op === 'cancel-join') data.phone = data.phone.filter(item => item.lease !== lease);
    if (current?.lease === lease) data.rooms = data.rooms.filter(r => r !== current);
    return 204;
  }
  data.pc = data.pc.filter(at => now - at < WINDOW);
  data.phone = data.phone.filter(item => now - item.at < WINDOW);
  if (op === 'phone') return join(data, call, now);
  if (data.pc.length >= 160 || (!current && data.rooms.length >= 8)) return 429;
  data.pc.push(now);
  data.rooms = data.rooms.filter(r => r !== current);
  data.rooms.push({ room, lease, until: now + PAIRED_LIFETIME_MS });
  return 204;
}

async function read(state: RoomState): Promise<Ledger> {
  return (await state.storage.get(KEY) as Ledger | undefined) ?? { pc: [], phone: [], rooms: [] };
}

async function vacant(rooms: PendantNamespace, { room, lease }: Lease, base: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();
  try {
    const stub = rooms.get(rooms.idFromName('v2:s:' + room));
    const request = new Request(new URL('/lease', base), { signal: controller.signal });
    const deadline = new Promise<null>(resolve => {
      timer = setTimeout(() => { resolve(null); controller.abort(); }, 1000);
    });
    const result = await Promise.race([stub.fetch(request), deadline]);
    return result?.status === 204 ? null : lease;
  } catch {
    // The cap limits cost. A lost reply must not block a new session.
    return lease;
  } finally {
    clearTimeout(timer);
  }
}

// Probe only at capacity. Other admissions may run during the probes, so
// re-read under the storage input gate and compare each original lease ID.
export async function updateLedger(state: RoomState, request: Request, now: number, rooms?: PendantNamespace): Promise<Response> {
  const op = request.headers.get('x-operation');
  const room = request.headers.get('x-room');
  const lease = request.headers.get('x-lease');
  if ((op !== 'pc' && op !== 'phone' && op !== 'release' && op !== 'cancel-join') || !room || !lease) {
    return new Response(null, { status: 400 });
  }
  let data = await read(state);
  if (rooms && op === 'pc' && data.rooms.length >= 8 && !data.rooms.some(r => r.room === room)
      && data.pc.filter(at => now - at < WINDOW).length < 160) {
    const dead = new Set(await Promise.all(data.rooms.slice(0,8).map(r => vacant(rooms, r, request.url))));
    data = await read(state);
    data.rooms = data.rooms.filter(r => !dead.has(r.lease));
  }
  const expiresAt = Number(request.headers.get('x-pc-expires'));
  const status = accountDecision(data, { op, room, lease, expiresAt }, now);
  if (status === 204) {
    await state.storage.put(KEY, data);
    await state.storage.setAlarm(now + PAIRED_LIFETIME_MS);
  }
  return new Response(null, { status });
}

export async function expireLedger(state: RoomState, now: number): Promise<boolean> {
  const data = await state.storage.get(KEY) as Ledger | undefined;
  if (!data) return false;
  const until = Math.max(...data.rooms.map(r => r.until), ...data.pc.map(t => t + WINDOW), ...data.phone.map(t => t.at + WINDOW));
  if (until > now) await state.storage.setAlarm(until);
  else await state.storage.delete(KEY);
  return true;
}

export async function accountCall(rooms: PendantNamespace, account: string, call: Call, origin: string): Promise<number> {
  const stub = rooms.get(rooms.idFromName('session-account:' + account));
  const internal = new Headers({ 'x-operation': call.op, 'x-room': call.room, 'x-lease': call.lease });
  if (call.op === 'phone' && call.expiresAt) internal.set('x-pc-expires', String(call.expiresAt));
  const response = await stub.fetch(new Request(new URL('/account', origin), { headers: internal }));
  return response.status;
}
