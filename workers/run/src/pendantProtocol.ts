/**
 * The phone pendant relay's wire rules (design study slice 1a): paths, the subprotocol that carries a side's token,
 * frames and the relay's own notices.
 *
 * - A room is `/api/pendant/<room>/<pc|phone>`, the room a canonical base64url 16-byte id the two sides derive from
 *   the QR code's key. The server never sees that key. The socket lives under `/api` like the Worker's other
 *   endpoints, so `/pendant` itself stays free for the pendant page.
 * - A side offers two subprotocols, `run-pendant.v1` and its token: the PC the base64url SHA-256 of the join value,
 *   the phone the join value itself. A header carries it, not the URL, so it stays out of URL logs.
 * - Clients send binary frames only. The relay passes each one on unread. Its own notices are small JSON text
 *   frames, so a client can always tell them from its peer's frames; they are hints, never authenticated.
 *
 * Dependency-free: the Worker is built from local modules only (tools/gates/src/build/worker.ts).
 */
import { base64url, fromBase64url, isToken } from './authCrypto.ts';
import { MAX_FRAME_BYTES } from './pendantLimits.ts';

export const PENDANT_PROTOCOL = 'run-pendant.v1';

export type PendantSide = 'pc' | 'phone';

/** The prefix routes.ts sends to the relay. */
export const PENDANT_API_PREFIX = '/api/pendant';

const PATH = /^\/api\/pendant\/([A-Za-z0-9_-]{22})\/(pc|phone)$/;

/** The room and side of a pendant path, or null for anything else. */
export function parsePendantPath(pathname: string): { room: string; side: PendantSide } | null {
  const match = PATH.exec(pathname);
  if (match === null) return null;
  const room = match[1] as string;
  return fromBase64url(room)?.length === 16 ? { room, side: match[2] as PendantSide } : null;
}

/** The token from a `Sec-WebSocket-Protocol` offer of exactly `run-pendant.v1, <token>`, or null. */
export function offeredToken(header: string | null): string | null {
  const parts = (header ?? '').split(',').map((part) => part.trim());
  if (parts.length !== 2 || parts[0] !== PENDANT_PROTOCOL) return null;
  return isToken(parts[1]) ? (parts[1] as string) : null;
}

export type FrameVerdict = 'relay' | 'text' | 'too-large';

export function frameVerdict(message: string | ArrayBuffer): FrameVerdict {
  if (typeof message === 'string') return 'text';
  return message.byteLength > MAX_FRAME_BYTES ? 'too-large' : 'relay';
}

export type NoticeKind = 'joined' | 'peer-joined' | 'peer-absent' | 'join-refused';

/**
 * A relay notice. `at` is the relay's clock (ms) when it was sent; the join notices add `peerSince`, when the peer's
 * socket opened, so each side can show the link's age. Fresh data is the two ends' own check, over their sealed frames.
 */
export function notice(kind: NoticeKind, at: number, peerSince?: number): string {
  return JSON.stringify(peerSince === undefined ? { relay: kind, at } : { relay: kind, at, peerSince });
}

/**
 * The one text frame a client may send: the runtime answers `ping` with `pong` itself (Hibernation auto-response),
 * so link timing costs no wake-up and never reaches the room. Any other client text ends the room.
 */
export const PING = 'ping';
export const PONG = 'pong';

/** Close codes the room sends. 1003 and 1009 are RFC 6455's; the 4000s are the relay's own. */
export const CLOSE = {
  textFrame: 1003,
  tooLarge: 1009,
  expired: 4001,
  peerLeft: 4002,
  /** The paired room reached PAIRED_LIFETIME_MS. */
  lifetime: 4003,
  /** A socket sent frames faster than FRAMES_PER_SECOND allows. */
  tooFast: 4004,
} as const;

/** True when `join` is a token whose SHA-256 is `joinHash`. Compares every character. */
export async function joinMatches(join: string, joinHash: string): Promise<boolean> {
  const bytes = isToken(join) ? fromBase64url(join) : null;
  if (bytes === null) return false;
  const actual = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  if (actual.length !== joinHash.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i += 1) diff |= actual.charCodeAt(i) ^ joinHash.charCodeAt(i);
  return diff === 0;
}
