/**
 * Fakes for the pendant relay tests: the subset of a Durable Object's state the room uses (Hibernation API sockets,
 * tags, attachments and one alarm). Node has no WebSocketPair and cannot build a 101 response, so the room's upgrade
 * is replaced by `fakeUpgrade`.
 */
import type { RoomDeps, Upgrade } from '../src/pendantRoom.ts';
import type { RoomSocket, RoomState } from '../src/pendantSockets.ts';
import { FakeSocket } from './pendantSocket.ts';

export { FakeSocket };

export class FakeState implements RoomState {
  readonly sockets: { ws: FakeSocket; tags: string[] }[] = [];
  alarm: number | null = null;
  autoResponse: unknown = null;
  /** Every storage call, in order: the room's only writes. */
  readonly storageLog: string[] = [];
  /**
   * The runtime may keep listing a socket after the room closed it, while the close handshake is pending
   * (CLOSING); its client may still send. True models that; false lists only sockets that have not closed.
   */
  listClosing = false;

  setWebSocketAutoResponse(pair: unknown): void {
    this.autoResponse = pair;
  }
  /** The room's stored keys (the tombstone). */
  readonly stored = new Map<string, unknown>();
  readonly storage = {
    delete: async (key: string) => this.stored.delete(key),
    get: (key: string): Promise<unknown> => Promise.resolve(this.stored.get(key)),
    put: (key: string, value: unknown): Promise<void> => {
      this.stored.set(key, value);
      this.storageLog.push(`put ${key}`);
      return Promise.resolve();
    },
    setAlarm: (at: number): Promise<void> => {
      this.alarm = at;
      this.storageLog.push(`setAlarm ${at}`);
      return Promise.resolve();
    },
    deleteAlarm: (): Promise<void> => {
      this.alarm = null;
      this.storageLog.push('deleteAlarm');
      return Promise.resolve();
    },
  };

  acceptWebSocket(ws: RoomSocket, tags: string[]): void {
    this.sockets.push({ ws: ws as FakeSocket, tags });
  }

  /** Like the runtime: accepted sockets that have not disconnected. */
  getWebSockets(tag?: string): RoomSocket[] {
    return this.sockets.filter((s) => (this.listClosing || s.ws.closed === null) && (tag === undefined || s.tags.includes(tag))).map((s) => s.ws);
  }

  socket(tag: string): FakeSocket | undefined {
    return this.sockets.find((s) => s.tags.includes(tag))?.ws;
  }
}

/** The room's upgrade with a plain 200 marker response (node refuses status 101). */
export function fakeUpgrade(): Upgrade {
  return { server: new FakeSocket(), response: new Response(null, { status: 200, headers: { 'x-fake-upgrade': '1', 'sec-websocket-protocol': 'run-pendant.v1' } }) };
}

/** Stands in for the runtime's `WebSocketRequestResponsePair('ping', 'pong')`. */
export const FAKE_PING_PAIR = { request: 'ping', response: 'pong' };

export function roomDeps(now: () => number): RoomDeps {
  return { now, upgrade: fakeUpgrade, pingPair: () => FAKE_PING_PAIR };
}

export const ROOM = 'AAECAwQFBgcICQoLDA0ODw';

/** 32 bytes as base64url (43 characters) and the base64url SHA-256 of those bytes. */
export async function joinPair(fill = 5): Promise<{ join: string; hash: string }> {
  const bytes = new Uint8Array(32).fill(fill);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return { join: Buffer.from(bytes).toString('base64url'), hash: Buffer.from(digest).toString('base64url') };
}

/** The internal request the route sends the room. */
export function roomRequest(side: string, token: string): Request {
  return new Request(`https://staging.run.synthetos.com/${side}`, { headers: { upgrade: 'websocket', 'x-pendant-token': token } });
}

export function bytes(n: number, fill = 1): ArrayBuffer {
  return new Uint8Array(n).fill(fill).buffer;
}
