/**
 * Fakes for the pendant relay tests: the subset of a Durable Object's state the room uses (Hibernation API sockets,
 * tags, attachments and one alarm). Node has no WebSocketPair and cannot build a 101 response, so the room's upgrade
 * is replaced by `fakeUpgrade`.
 */
import type { RoomDeps, RoomSocket, RoomState, Upgrade } from '../src/pendantRoom.ts';
import { FakeSocket } from './pendantSocket.ts';

export { FakeSocket };

export class FakeState implements RoomState {
  readonly sockets: { ws: FakeSocket; tags: string[] }[] = [];
  alarm: number | null = null;
  autoResponse: unknown = null;

  setWebSocketAutoResponse(pair: unknown): void {
    this.autoResponse = pair;
  }
  readonly storage = {
    setAlarm: (at: number): Promise<void> => {
      this.alarm = at;
      return Promise.resolve();
    },
    deleteAlarm: (): Promise<void> => {
      this.alarm = null;
      return Promise.resolve();
    },
  };

  acceptWebSocket(ws: RoomSocket, tags: string[]): void {
    this.sockets.push({ ws: ws as FakeSocket, tags });
  }

  /** Like the runtime: accepted sockets that have not closed. */
  getWebSockets(tag?: string): RoomSocket[] {
    return this.sockets.filter((s) => s.ws.closed === null && (tag === undefined || s.tags.includes(tag))).map((s) => s.ws);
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
