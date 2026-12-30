/**
 * The phone pendant relay's wire rules (design study slice 1a): paths, the subprotocol that carries a side's token,
 * frames and the relay's own notices.
 *
 * - A room is `/api/pendant/<room>/<pc|phone>`, the room a canonical base64url 16-byte id. The socket lives under
 *   `/api` like the Worker's other endpoints, so `/pendant` itself stays free for the pendant page.
 * - A side offers two subprotocols, `run-pendant.v1` and its token: the PC the join hash H (base64url SHA-256 of the
 *   join value's 32 bytes), the phone the join value itself. A header carries it, not the URL, so it stays out of URL
 *   logs. The Worker hashes the phone's value at once and forwards only H: the room never sees a join value.
 * - Accepted residual (red-team F6): the Worker itself still receives the phone's join value in that outer header,
 *   and the PC's outer header carries H. H with a run.connect account can open the room only before the real PC
 *   does (the real PC then gets 410); once the PC has opened it, the id is used.
 * - The room id is bound to H: room = base64url(first 16 bytes of SHA-256("run-pendant room" || H's 32 bytes))
 *   (roomFor). The Worker refuses any other room id for that H, so knowing a room id is not enough to open it, and
 *   a phone value that does not belong to a given room never reaches that room. It does not stop invented pairs:
 *   anyone can pick a value, compute its room id and reach that fresh, empty room, which refuses the phone (403)
 *   with no storage read. Only the per-address counts (/64 and /48) bound those (red-team R3).
 * - For 1b the binding fixes the derivation order: the two ends derive the join value from the QR code's key K
 *   (for example HKDF(K, "join")), then H from the join value, then the room from H. The room is no longer a
 *   separate derivation of K. The server never sees K.
 * - A room id opens once: the PC's opening marks it used before its socket is accepted (pendantRoom.ts), so a new
 *   pairing needs a new QR code, and the mark holds however the room ends.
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
  /** V2 only, on natural session end after the phone signed out. */
  signedOut: 4011,
} as const;

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

/** The join hash H: base64url SHA-256 of the join value's 32 bytes, or null when `join` is not a token. */
export async function joinHashOf(join: string): Promise<string | null> {
  const bytes = isToken(join) ? fromBase64url(join) : null;
  return bytes === null ? null : base64url(await sha256(bytes));
}

/** Equality of two join hashes, comparing every character. */
export function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const ROOM_LABEL = new TextEncoder().encode('run-pendant room');

/** The room id bound to join hash H: the first 16 bytes of SHA-256("run-pendant room" || H's 32 bytes), or null. */
export async function roomFor(joinHash: string): Promise<string | null> {
  const bytes = isToken(joinHash) ? fromBase64url(joinHash) : null;
  if (bytes === null) return null;
  const input = new Uint8Array(ROOM_LABEL.length + bytes.length);
  input.set(ROOM_LABEL);
  input.set(bytes, ROOM_LABEL.length);
  return base64url((await sha256(input)).subarray(0, 16));
}
