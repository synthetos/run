/**
 * Durable Object entry for pendant rooms. V2 pairing and session lifecycle live in
 * pendantV2Room.ts, with an account object in pendantLedger.ts. The one-use rules
 * below describe the legacy v1 path (design study slice 1a).
 *
 * - The PC opens the room with the join hash H. Exactly one PC socket; the room then waits JOIN_WINDOW_MS (120 s)
 *   for its phone, an alarm ends it otherwise. The Worker has already checked that the room id is bound to H.
 * - Phones join with the hash the Worker computed from their join value (the room never sees the value), at most
 *   MAX_PHONE_JOINS times per room (one for now). A wrong hash, a phone over that count or a late phone is refused
 *   and the PC is told (`join-refused`).
 * - A room id opens once. The PC's opening writes a `used` mark before its socket is accepted, so a later PC opening
 *   of that id is refused (410) however the room ended: by a handler, or by the runtime dropping its sockets with
 *   no handler run (a deploy or a reset). A phone joins only a live PC, so a used room with no PC refuses it.
 * - Binary frames of at most MAX_FRAME_BYTES pass between the two sides unread. A frame for an absent peer is
 *   dropped and its sender told (`peer-absent`): nothing is queued, so nothing old is ever delivered late. A text
 *   frame or a larger frame ends the room. The runtime answers a client `ping` with `pong` without waking the room.
 * - The join notices tell each side when its peer connected (`peerSince`, relay clock), for a link-age display.
 * - When either side leaves (close or error), the room closes the other side too. Nothing is reopened: a later
 *   phone finds no PC and is refused. A paired room also ends PAIRED_LIFETIME_MS (12 h) after the join, by alarm.
 * - No relay watchdog: liveness is the two ends' business, over their sealed channel (pendantLimits.ts, "Limits").
 *   The relay cannot read ticks, and a relay timer cannot stop a machine.
 * - An ended room marks each socket ended before closing it (pendantSockets.ts): the runtime may go on listing a
 *   closing socket, and its client may still send. Ended sockets relay nothing, admit nothing and are not ended twice.
 * - A PC opening awaits only the `used` read, first; a phone join awaits nothing. Every check after that reads the
 *   room as it is then and nothing awaits until the socket is accepted, so two openings at once open one room and
 *   two joins at once admit one phone at most.
 * - Reconnection (not built; for 1c to decide): today a phone that locks or changes network must scan again. A short
 *   rejoin window would keep the room open when the phone leaves, with the PC attachment holding a rejoin deadline and
 *   the SHA-256 of a rejoin proof the two ends derive from their session, and the alarm ending the room when that
 *   deadline passes. A rejoin restores watching only: it must never resume manual control by itself (spec §9).
 *
 * Sockets are accepted through the WebSocket Hibernation API, so an idle room is evicted from memory and not billed
 * for duration. All room state lives on the sockets (tags and attachments) and in the one alarm, so a fresh instance
 * after eviction knows the room from `getWebSockets()` alone. Storage holds the alarm and the `used` mark: one small
 * key kept for good per opened room id, one storage write per PC opening.
 *
 * A plain class with `constructor(state, env)`: the Worker build takes local modules only, so it cannot import
 * `DurableObject` from `cloudflare:workers` (tools/gates/src/build/worker.ts).
 */
import { CLOSE, frameVerdict, notice, PENDANT_PROTOCOL, PING, PONG, sameHash, type NoticeKind } from './pendantProtocol.ts';
import { JOIN_WINDOW_MS, MAX_PHONE_JOINS, PAIRED_LIFETIME_MS } from './pendantLimits.ts';
import { FrameBudget } from './pendantBudget.ts';
import { V2Room } from './pendantV2Room.ts';
import type { AuthEnv } from './authConfig.ts';
import { expireLedger, updateLedger } from './pendantLedger.ts';
import type { PendantNamespace } from './pendantRoute.ts';
import { type Pc, type PcAttachment, RoomSockets, type RoomSocket, type RoomState, tryClose, trySend } from './pendantSockets.ts';

/** A new socket pair: the server end to accept, and the 101 response that hands the client end over. */
export interface Upgrade {
  readonly server: RoomSocket;
  readonly response: Response;
}

export interface RoomDeps {
  readonly now: () => number;
  readonly upgrade: (protocol?: string) => Upgrade;
  /** The runtime's `WebSocketRequestResponsePair(PING, PONG)`. */
  readonly pingPair: () => unknown;
}

/** The runtime's socket pair. `WebSocketPair` and the `webSocket` response field are Workers-only, so not typed here. */
function workerUpgrade(protocol = PENDANT_PROTOCOL): Upgrade {
  const Pair = (globalThis as unknown as { WebSocketPair: new () => { 0: unknown; 1: RoomSocket } }).WebSocketPair;
  const pair = new Pair();
  const init = { status: 101, webSocket: pair[0], headers: { 'sec-websocket-protocol': protocol } };
  return { server: pair[1], response: new Response(null, init as ResponseInit) };
}

function workerPingPair(): unknown {
  const Pair = (globalThis as unknown as { WebSocketRequestResponsePair: new (request: string, response: string) => unknown }).WebSocketRequestResponsePair;
  return new Pair(PING, PONG);
}

const DEFAULT_DEPS: RoomDeps = { now: () => Date.now(), upgrade: workerUpgrade, pingPair: workerPingPair };

/** The one storage key besides the alarm: set when the PC opens the room, so its id never opens again. */
const USED = 'used';

function refuse(status: number): Response {
  return new Response(null, { status });
}

/** Codes a server may send back in a Close frame (RFC 6455 §7.4: 1005, 1006 and 1015 never go on the wire). */
function sendable(code: number): boolean {
  return code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code);
}

function localClaim(request:Request,side:string) {
  return /^\/[ps]\/phone$/.test(side) && request.headers.get('x-room')?.startsWith('local:');
}

export class PendantRoom {
  readonly #state: RoomState;
  readonly #deps: RoomDeps;
  readonly #sockets: RoomSockets;
  readonly #budget = new FrameBudget();
  readonly #v2?: V2Room;
  readonly #rooms: PendantNamespace | undefined;

  constructor(state: RoomState, env: unknown, deps: RoomDeps = DEFAULT_DEPS) {
    this.#state = state;
    this.#deps = deps;
    this.#sockets = new RoomSockets(state);
    const rooms = (env as { PENDANT_ROOMS?: PendantNamespace } | undefined)?.PENDANT_ROOMS;
    this.#rooms = rooms;
    const accounts = (env as AuthEnv|undefined)?.ACCOUNTS;
    if (rooms) this.#v2 = new V2Room({ rooms, state, deps, sockets: this.#sockets, accounts });
    state.setWebSocketAutoResponse(deps.pingPair());
  }

  /** The route's internal upgrade request: `/pc` or `/phone`, with the side's token in `x-pendant-token`. */
  async fetch(request: Request): Promise<Response> {
    const token = request.headers.get('x-pendant-token');
    const side = new URL(request.url).pathname;
    if (side === '/account') return updateLedger(this.#state, request, this.#deps.now(), this.#rooms);
    if (side === '/lease' && this.#v2) return new Response(null, { status: this.#v2.occupied() ? 204 : 410 });
    if (this.#v2 && token && (side.startsWith('/s/') || side.startsWith('/p/'))) {
      if (localClaim(request,side)) return this.#v2.local.claim(request,side==='/p/phone',token);
      return this.#v2.fetch(request, token);
    }
    if (side !== '/pc' && side !== '/phone') return refuse(404);
    if (token === null || token === '') return refuse(400);
    return side === '/pc' ? this.#openPc(token) : this.#joinPhone(token);
  }

  async webSocketMessage(ws: RoomSocket, message: string | ArrayBuffer): Promise<void> {
    const role = this.#sockets.roleOf(ws);
    if (role === null) return;
    const allowed=this.#budget.take(ws,this.#deps.now());
    const verdict = frameVerdict(message);
    const pc=this.#sockets.pc();
    if(pc?.attachment.local && this.#v2){
      const result=await this.#v2.local.handle(pc,ws,message,allowed && verdict!=='too-large');
      if(result==='expired') return this.#end(CLOSE.expired,'expired');
      if(result==='handled' || !this.#sockets.isLive(ws)) return;
    }
    if (!allowed) return this.#end(CLOSE.tooFast, 'too many frames');
    if (verdict === 'text') return this.#end(CLOSE.textFrame, 'text frame');
    if (verdict === 'too-large') return this.#end(CLOSE.tooLarge, 'frame too large');
    // One peer per side while MAX_PHONE_JOINS is 1. More watchers need the PC's frames addressed to one phone.
    const peer = this.#sockets.live(role === 'pc' ? 'phone' : 'pc')[0];
    if (peer === undefined || !trySend(peer, message)) this.#tell(ws, 'peer-absent');
  }

  /** Either side leaving ends the room. With watchers, a phone leaving would end only its own link. */
  async webSocketClose(ws: RoomSocket, code: number, reason: string, _wasClean: boolean): Promise<void> {
    // Only a live socket's close ends the room (first, while the runtime still lists it). A late close for a socket
    // the room already ended does nothing to the room. Either way the client's close is answered.
    const left=this.#v2?.local.leave(ws);
    if(left) return left;
    const signedOut = this.#sockets.isLive(ws) && this.#v2?.signedOut();
    const ended = this.#sockets.isLive(ws) && this.#sockets.closeAll(signedOut ? CLOSE.signedOut : CLOSE.peerLeft, 'peer left', ws);
    if (signedOut) tryClose(ws,CLOSE.signedOut,'signed out');
    else if (sendable(code)) tryClose(ws, code, reason);
    else tryClose(ws);
    if (ended) await this.#cleanup();
  }

  async webSocketError(ws: RoomSocket, _error: unknown): Promise<void> {
    const left=this.#v2?.local.leave(ws);
    if(left) return left;
    if (this.#sockets.isLive(ws)) await this.#end(this.#v2?.signedOut() ? CLOSE.signedOut : CLOSE.peerLeft, 'peer left', ws);
  }

  /** The deadlines: an unjoined room ends; a paired room ends at the end of its lifetime (an early alarm re-arms). */
  async alarm(): Promise<void> {
    if (await expireLedger(this.#state, this.#deps.now()) || await this.#v2?.alarm()) return;
    const pc = this.#sockets.pc();
    if (pc === null) return;
    if (pc.attachment.joins === 0) return this.#end(CLOSE.expired, 'not joined in time');
    const until = pc.attachment.pairedUntil ?? pc.attachment.openedAt + PAIRED_LIFETIME_MS;
    if (this.#deps.now() >= until) return this.#end(CLOSE.lifetime, 'paired lifetime over');
    await this.#state.storage.setAlarm(until);
  }

  async #openPc(joinHash: string): Promise<Response> {
    // A room id opens once: a new pairing gets a new room id from its new QR code.
    if ((await this.#state.storage.get(USED)) === true) return refuse(410);
    // Any listed socket of either side, even one still closing, keeps the room. Nothing awaits from here to
    // acceptWebSocket. The mark is written before the socket is accepted, so the id is used however the room
    // ends, by a handler or by the runtime dropping its sockets (a deploy or a reset) with no handler run.
    if (this.#state.getWebSockets().length > 0) return refuse(409);
    const marked = this.#state.storage.put(USED, true);
    const { server, response } = this.#deps.upgrade();
    const openedAt = this.#deps.now();
    const expiresAt = openedAt + JOIN_WINDOW_MS;
    this.#state.acceptWebSocket(server, ['pc']);
    server.serializeAttachment({ role: 'pc', joinHash, openedAt, expiresAt, joins: 0 } satisfies PcAttachment);
    try {
      await marked;
    } catch (error) {
      // The id is not marked used, so the accepted socket must not stay: end the room (no phone can join it) and
      // fail the opening; the Worker answers 500 and the client never gets the socket.
      this.#sockets.closeAll(CLOSE.peerLeft, 'not opened');
      throw error;
    }
    await this.#state.storage.setAlarm(expiresAt);
    return response;
  }

  /**
   * The phone's join, with the join hash the Worker computed from its value: the room never sees the value. Every
   * refusal is the same bare 403 (no room, ended, full, late or wrong), so a phone learns nothing about the room;
   * the PC, when there is one, is told. A phone joins only a live PC, so it needs no storage read: nothing awaits
   * from here to acceptWebSocket, and the checks and the admission are one step.
   */
  async #joinPhone(joinHash: string): Promise<Response> {
    const pc = this.#sockets.pc();
    if (pc === null) return refuse(403);
    if (!this.#mayJoin(pc) || !sameHash(joinHash, pc.attachment.joinHash)) return this.#refuseJoin(pc.ws);
    return this.#admit(pc);
  }

  /** Whether a phone may still join: under the join count and before the deadline. */
  #mayJoin(pc: Pc): boolean {
    if (pc.attachment.joins >= MAX_PHONE_JOINS || this.#sockets.live('phone').length >= MAX_PHONE_JOINS) return false;
    return this.#deps.now() < pc.attachment.expiresAt;
  }

  async #admit({ ws, attachment }: Pc): Promise<Response> {
    const now = this.#deps.now();
    const pairedUntil = now + PAIRED_LIFETIME_MS;
    const { server, response } = this.#deps.upgrade();
    this.#state.acceptWebSocket(server, ['phone']);
    server.serializeAttachment({ role: 'phone', openedAt: now });
    ws.serializeAttachment({ ...attachment, joins: attachment.joins + 1, pairedUntil } satisfies PcAttachment);
    this.#tell(ws, 'peer-joined', now);
    this.#tell(server, 'joined', attachment.openedAt);
    await this.#state.storage.setAlarm(pairedUntil);
    return response;
  }

  #refuseJoin(pc: RoomSocket): Response {
    this.#tell(pc, 'join-refused');
    return refuse(403);
  }

  #tell(ws: RoomSocket, kind: NoticeKind, peerSince?: number): void {
    if (this.#sockets.live('v2').includes(ws)) {
      trySend(ws, kind);
      return;
    }
    trySend(ws, notice(kind, this.#deps.now(), peerSince));
  }

  /** Ends the room once (RoomSockets.closeAll), then clears its alarm. With nothing live left it does nothing. */
  async #end(code: number, reason: string, except?: RoomSocket): Promise<void> {
    if (this.#sockets.closeAll(code, reason, except)) await this.#cleanup();
  }

  async #cleanup() {
    if (!await this.#v2?.ended()) await this.#state.storage.deleteAlarm();
  }
}
