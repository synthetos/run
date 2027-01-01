// V2 wire grammar. Routing and admission remain separate.
import { fromBase64url, isToken } from './authCrypto.ts';

export const PENDANT_PROTOCOL = 'run-pendant.v2';
export const LOCAL_PROTOCOL = 'run-pendant.local.v2';
export const SUBJECT_LABEL = 'run-pendant subject v1';
export const PING = 'ping';
export const PONG = 'pong';

const path = /^\/api\/pendant\/(p|s)\/([A-Za-z0-9_-]{22})\/(pc|phone)$/;
type Path = { kind: 'pair' | 'session'; room: string; side: 'pc' | 'phone' };

export function parsePendantPath(pathname: string): Path | null {
  const match = path.exec(pathname);
  if (!match) return null;
  const room = String(match[2]);
  if (fromBase64url(room)?.length !== 16) return null;
  return {
    kind: match[1] === 'p' ? 'pair' : 'session',
    room,
    side: match[3] === 'pc' ? 'pc' : 'phone',
  };
}

export function offeredToken(header: string | null, protocol=PENDANT_PROTOCOL): string | null {
  const parts = (header ?? '').split(',').map(s => s.replace(/^[ \t]+|[ \t]+$/g, ''));
  if (parts.length !== 2 || parts[0] !== protocol) return null;
  const token = String(parts[1]);
  return isToken(token) ? token : null;
}

const notices = ['joined', 'peer-joined', 'peer-absent', 'join-refused', 'peer-signed-out'] as const;
type Notice = typeof notices[number];

// No timestamps or JSON wrappers. Notices are hints, never proof of peer identity.
export function notice(kind: Notice): string {
  return kind;
}

export function parseNotice(message: unknown): Notice | null {
  return notices.find(kind => kind === message) ?? null;
}
