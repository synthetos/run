/**
 * The phone pendant relay room: one Durable Object per pairing (design study slice 1a).
 *
 * - The PC opens the room with the SHA-256 of the join value. Exactly one PC socket; the room then waits
 *   JOIN_WINDOW_MS (120 s) for its phone, an alarm ends it otherwise.
 * - One phone joins, once, by presenting the join value. A wrong value, a second phone or a late phone is refused
 *   and the PC is told (`join-refused`).
 * - Binary frames of at most MAX_FRAME_BYTES pass between the two sides unread. A frame for an absent peer is
 *   dropped and its sender told (`peer-absent`): nothing is queued. A text frame or a larger frame ends the room.
 * - When either side leaves (close or error), the room closes the other side too. Nothing is reopened: a later
 *   phone finds no PC and is refused. Liveness beyond that is the two ends' business, over their sealed channel.
 *
 * Sockets are accepted through the WebSocket Hibernation API, so an idle room is evicted from memory and not billed
 * for duration. All room state lives on the sockets (tags and attachments) and in the one alarm, so a fresh instance
 * after eviction knows the room from `getWebSockets()` alone. Nothing is written to storage but the alarm.
 *
 * A plain class with `constructor(state, env)`: the Worker build takes local modules only, so it cannot import
 * `DurableObject` from `cloudflare:workers` (tools/gates/src/build/worker.ts).
 */
import { CLOSE, frameVerdict, joinMatches, notice, PENDANT_PROTOCOL, type NoticeKind } from './pendantProtocol.ts';
import { JOIN_WINDOW_MS } from './pendantLimits.ts';

/** The Hibernation API's server-side socket, as far as the room uses it. */
export interface RoomSocket {
  send(message: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}

/** The subset of `DurableObjectState` the room uses. */
export interface RoomState {
  acceptWebSocket(ws: RoomSocket, tags: string[]): void;
  getWebSockets(tag?: string): RoomSocket[];
  readonly storage: { setAlarm(scheduledTime: number): Promise<void>; deleteAlarm(): Promise<void> };
}

/** A new socket pair: the server end to accept, and the 101 response that hands the client end over. */
export interface Upgrade {
  readonly server: RoomSocket;
  readonly response: Response;
}

export interface RoomDeps {
  readonly now: () => number;
  readonly upgrade: () => Upgrade;
}

interface PcAttachment {
  readonly role: 'pc';
  readonly joinHash: string;
  readonly expiresAt: number;
  readonly joined: boolean;
}

/** The runtime's socket pair. `WebSocketPair` and the `webSocket` response field are Workers-only, so not typed here. */
function workerUpgrade(): Upgrade {
  const Pair = (globalThis as unknown as { WebSocketPair: new () => { 0: unknown; 1: RoomSocket } }).WebSocketPair;
  const pair = new Pair();
  const init = { status: 101, webSocket: pair[0], headers: { 'sec-websocket-protocol': PENDANT_PROTOCOL } };
  return { server: pair[1], response: new Response(null, init as ResponseInit) };
}

const DEFAULT_DEPS: RoomDeps = { now: () => Date.now(), upgrade: workerUpgrade };

function refuse(status: number): Response {
  return new Response(null, { status });
}

function pcAttachment(ws: RoomSocket): PcAttachment | null {
  const value = ws.deserializeAttachment() as Partial<PcAttachment> | null;
  if (value?.role !== 'pc' || typeof value.joinHash !== 'string' || typeof value.expiresAt !== 'number') return null;
  return { role: 'pc', joinHash: value.joinHash, expiresAt: value.expiresAt, joined: value.joined === true };
}

/** Sends, and reports whether the socket took it (a closed or failed socket did not). */
function trySend(ws: RoomSocket, message: string | ArrayBuffer): boolean {
  try {
    ws.send(message);
    return true;
  } catch {
    return false;
  }
}

function tryClose(ws: RoomSocket, code?: number, reason?: string): void {
  try {
    if (code === undefined) ws.close();
    else ws.close(code, reason);
  } catch {
    // Already closed or closing: nothing more to do.
  }
}

/** Codes a server may send back in a Close frame (RFC 6455 §7.4: 1005, 1006 and 1015 never go on the wire). */
function sendable(code: number): boolean {
  return code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code);
}

export class PendantRoom {
  readonly #state: RoomState;
  readonly #deps: RoomDeps;

  constructor(state: RoomState, _env: unknown, deps: RoomDeps = DEFAULT_DEPS) {
    this.#state = state;
    this.#deps = deps;
  }

  /** The route's internal upgrade request: `/pc` or `/phone`, with the side's token in `x-pendant-token`. */
  async fetch(request: Request): Promise<Response> {
    const token = request.headers.get('x-pendant-token');
    const side = new URL(request.url).pathname;
    if (side !== '/pc' && side !== '/phone') return refuse(404);
    if (token === null || token === '') return refuse(400);
    return side === '/pc' ? this.#openPc(token) : this.#joinPhone(token);
  }

  async webSocketMessage(ws: RoomSocket, message: string | ArrayBuffer): Promise<void> {
    const role = this.#roleOf(ws);
    if (role === null) return;
    const verdict = frameVerdict(message);
    if (verdict === 'text') return this.#end(CLOSE.textFrame, 'text frame');
    if (verdict === 'too-large') return this.#end(CLOSE.tooLarge, 'frame too large');
    const peer = this.#state.getWebSockets(role === 'pc' ? 'phone' : 'pc')[0];
    if (peer === undefined || !trySend(peer, message)) this.#tell(ws, 'peer-absent');
  }

  async webSocketClose(ws: RoomSocket, code: number, reason: string, _wasClean: boolean): Promise<void> {
    if (sendable(code)) tryClose(ws, code, reason);
    else tryClose(ws);
    await this.#end(CLOSE.peerLeft, 'peer left', ws);
  }

  async webSocketError(ws: RoomSocket, _error: unknown): Promise<void> {
    await this.#end(CLOSE.peerLeft, 'peer left', ws);
  }

  /** The join deadline: an unjoined room ends; a joined room has nothing left to time. */
  async alarm(): Promise<void> {
    const pc = this.#pc();
    if (pc !== null && !pc.attachment.joined) await this.#end(CLOSE.expired, 'not joined in time');
  }

  async #openPc(joinHash: string): Promise<Response> {
    if (this.#state.getWebSockets('pc').length > 0) return refuse(409);
    const { server, response } = this.#deps.upgrade();
    const expiresAt = this.#deps.now() + JOIN_WINDOW_MS;
    this.#state.acceptWebSocket(server, ['pc']);
    server.serializeAttachment({ role: 'pc', joinHash, expiresAt, joined: false } satisfies PcAttachment);
    await this.#state.storage.setAlarm(expiresAt);
    return response;
  }

  async #joinPhone(join: string): Promise<Response> {
    const pc = this.#pc();
    if (pc === null) return refuse(404);
    const { ws, attachment } = pc;
    if (attachment.joined || this.#state.getWebSockets('phone').length > 0) return this.#refuseJoin(ws, 409);
    if (this.#deps.now() >= attachment.expiresAt) return this.#refuseJoin(ws, 410);
    if (!(await joinMatches(join, attachment.joinHash))) return this.#refuseJoin(ws, 403);
    const { server, response } = this.#deps.upgrade();
    this.#state.acceptWebSocket(server, ['phone']);
    server.serializeAttachment({ role: 'phone' });
    ws.serializeAttachment({ ...attachment, joined: true } satisfies PcAttachment);
    await this.#state.storage.deleteAlarm();
    this.#tell(ws, 'peer-joined');
    return response;
  }

  #refuseJoin(pc: RoomSocket, status: number): Response {
    this.#tell(pc, 'join-refused');
    return refuse(status);
  }

  #pc(): { ws: RoomSocket; attachment: PcAttachment } | null {
    const ws = this.#state.getWebSockets('pc')[0];
    const attachment = ws === undefined ? null : pcAttachment(ws);
    return ws === undefined || attachment === null ? null : { ws, attachment };
  }

  #roleOf(ws: RoomSocket): 'pc' | 'phone' | null {
    if (this.#state.getWebSockets('pc').includes(ws)) return 'pc';
    return this.#state.getWebSockets('phone').includes(ws) ? 'phone' : null;
  }

  #tell(ws: RoomSocket, kind: NoticeKind): void {
    trySend(ws, notice(kind));
  }

  /** Ends the room: every other socket closed with `code`, the alarm cleared. */
  async #end(code: number, reason: string, except?: RoomSocket): Promise<void> {
    for (const ws of this.#state.getWebSockets()) if (ws !== except) tryClose(ws, code, reason);
    await this.#state.storage.deleteAlarm();
  }
}
