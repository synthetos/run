/**
 * The pendant room's sockets (pendantRoom.ts): which are live, which side each is, the PC's attachment, and ending
 * them all once.
 *
 * The runtime may go on listing a socket after the room closed it, while the close handshake is pending (CLOSING),
 * and its client may still send (Cloudflare's DurableObjectState.getWebSockets reference). So an ended room marks
 * each socket's attachment ended before closing it, and "live" means listed and not marked. A fresh instance after
 * eviction reads the marks; this instance also remembers the sockets it ended, in case the runtime refuses an
 * attachment write on a closing socket.
 */
import { MAX_PHONE_JOINS, PAIRED_LIFETIME_MS } from './pendantLimits.ts';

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
  setWebSocketAutoResponse(pair: unknown): void;
  readonly storage: {
    delete(key: string): Promise<boolean>;
    get(key: string): Promise<unknown>;
    put(key: string, value: unknown): Promise<void>;
    setAlarm(scheduledTime: number): Promise<void>;
    deleteAlarm(): Promise<void>;
  };
}

export type Candidate = { id:string; deadline:number; step:number };
export type LocalOwner = { room:string; pair:boolean; account:string; lease:string; origin:string; saving?:true; candidate?:Candidate };

export interface PcAttachment {
  readonly role: 'pc';
  readonly local?: LocalOwner;
  readonly joinHash: string;
  readonly openedAt: number;
  readonly expiresAt: number;
  /** Phones admitted so far, ever: the count MAX_PHONE_JOINS bounds. */
  readonly joins: number;
  /** Set at the join: when the paired room ends whatever its traffic (PAIRED_LIFETIME_MS). */
  readonly pairedUntil?: number;
}

export type Pc = { readonly ws: RoomSocket; readonly attachment: PcAttachment };

/** What an ended room leaves on each socket the runtime may still list. */
const ENDED = { ended: true } as const;

function pcAttachment(ws: RoomSocket): PcAttachment | null {
  const value = ws.deserializeAttachment() as Partial<PcAttachment> | null;
  if (value?.role !== 'pc' || typeof value.joinHash !== 'string' || typeof value.expiresAt !== 'number' || typeof value.openedAt !== 'number') return null;
  const joins = typeof value.joins === 'number' ? value.joins : MAX_PHONE_JOINS;
  const pairedUntil = typeof value.pairedUntil === 'number' ? value.pairedUntil : value.openedAt + PAIRED_LIFETIME_MS;
  return { ...(value.local?{local:value.local}:{}), role: 'pc', joinHash: value.joinHash, openedAt: value.openedAt, expiresAt: value.expiresAt, joins, pairedUntil };
}

function isEnded(ws: RoomSocket): boolean {
  try {
    return (ws.deserializeAttachment() as { ended?: unknown } | null)?.ended === true;
  } catch {
    return true;
  }
}

/** Sends, and reports whether the socket took it (a closed or failed socket did not). */
export function trySend(ws: RoomSocket, message: string | ArrayBuffer): boolean {
  try {
    ws.send(message);
    return true;
  } catch {
    return false;
  }
}

export function tryClose(ws: RoomSocket, code?: number, reason?: string): void {
  try {
    if (code === undefined) ws.close();
    else ws.close(code, reason);
  } catch {
    // Already closed or closing: nothing more to do.
  }
}

export class RoomSockets {
  readonly #state: RoomState;
  readonly #gone = new WeakSet<RoomSocket>();

  constructor(state: RoomState) {
    this.#state = state;
  }

  /** Listed sockets the room has not ended. */
  live(tag?: string): RoomSocket[] {
    return this.#state.getWebSockets(tag).filter((ws) => this.isLive(ws));
  }

  isLive(ws: RoomSocket): boolean {
    return !this.#gone.has(ws) && !isEnded(ws);
  }

  roleOf(ws: RoomSocket): 'pc' | 'phone' | null {
    if (this.live('pc').includes(ws)) return 'pc';
    return this.live('phone').includes(ws) ? 'phone' : null;
  }

  /** The live PC socket and its attachment, or null when there is none. */
  pc(): Pc | null {
    const ws = this.live('pc')[0];
    const attachment = ws === undefined ? null : pcAttachment(ws);
    return ws === undefined || attachment === null ? null : { ws, attachment };
  }

  retire(ws:RoomSocket,code:number,reason:string) {
    this.#gone.add(ws);
    try { ws.serializeAttachment(ENDED); } finally { tryClose(ws,code,reason); }
  }

  /**
   * Without awaiting: marks every live socket ended and closes every one but `except` with `code`. False when nothing
   * was live, so the room had already ended.
   */
  closeAll(code: number, reason: string, except?: RoomSocket): boolean {
    const live = this.live();
    for (const ws of live) {
      this.#gone.add(ws);
      try {
        ws.serializeAttachment(ENDED);
      } catch {
        // A socket that refuses the write is still remembered by this instance.
      }
      if (ws !== except) tryClose(ws, code, reason);
    }
    return live.length > 0;
  }
}
