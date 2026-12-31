/**
 * Shared frame and room rules. The public route uses pendantProtocolV2.ts.
 * The existing PendantRoom class still understands its older internal sockets
 * and notices. No public upgrade creates such a socket.
 */
import { base64url, fromBase64url, isToken } from './authCrypto.ts';
import { MAX_FRAME_BYTES } from './pendantLimits.ts';

export const PENDANT_PROTOCOL = 'run-pendant.v1';

export type PendantSide = 'pc' | 'phone';

/** The prefix routes.ts sends to the relay. */
export const PENDANT_API_PREFIX = '/api/pendant';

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
