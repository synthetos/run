/**
 * The edge address a rate limit counts, and its keyed hash (used by the sign-in start limit, authLogin.ts).
 *
 * An IPv4 address counts as itself. An IPv6 address counts as its /64: one subscriber usually holds a whole /64 or
 * more, so counting full IPv6 addresses lets one client rotate past any per-address limit. An IPv4-mapped IPv6
 * address counts as its IPv4 address. A missing address is `unknown`, and anything unreadable counts as its own
 * spelling: both fail closed (they share a count, never escape one). Cloudflare sets CF-Connecting-IP itself, so a
 * client cannot choose the spelling.
 *
 * Only the keyed hash of the counted part is ever stored (addressKey), never the address.
 */
import { keyedHash } from './authCrypto.ts';

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const GROUP = /^[0-9a-f]{1,4}$/;

function ipv4Octets(text: string): number[] | null {
  const m = IPV4.exec(text);
  if (m === null) return null;
  const octets = m.slice(1).map(Number);
  return octets.every((o) => o <= 255) ? octets : null;
}

/** An IPv6 address's text with a dotted IPv4 tail rewritten as two groups, or null when that tail is invalid. */
function withoutDottedTail(text: string): string | null {
  const dot = text.lastIndexOf(':');
  const tail = text.slice(dot + 1);
  if (!tail.includes('.')) return text;
  const octets = ipv4Octets(tail);
  if (octets === null) return null;
  const [a = 0, b = 0, c = 0, d = 0] = octets;
  return `${text.slice(0, dot + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
}

/** The eight 16-bit groups of an IPv6 address, or null when it is not one. */
function ipv6Groups(ip: string): number[] | null {
  const text = withoutDottedTail(ip.toLowerCase());
  if (text === null || !text.includes(':')) return null;
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const split = (s: string | undefined): string[] => (s === undefined || s === '' ? [] : s.split(':'));
  const head = split(halves[0]);
  const tail = split(halves[1]);
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array<string>(halves.length === 1 ? 0 : missing).fill('0'), ...tail];
  return groups.every((g) => GROUP.test(g)) ? groups.map((g) => parseInt(g, 16)) : null;
}

/** The part of an edge address one rate-limit count covers: IPv4 as is, IPv6 as its /64. */
export function rateAddress(ip: string | null): string {
  if (ip === null || ip === '') return 'unknown';
  if (ipv4Octets(ip) !== null) return ip;
  const g = ipv6Groups(ip);
  if (g === null) return ip;
  const [g0, g1, g2, g3, g4, g5, g6 = 0, g7 = 0] = g;
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) return [g6 >> 8, g6 & 255, g7 >> 8, g7 & 255].join('.');
  return `${[g0, g1, g2, g3].map((n = 0) => n.toString(16)).join(':')}::/64`;
}

/** The keyed hash (32 hex characters) of the counted part of `ip`, for a rate bucket name. */
export async function addressKey(rateKey: Uint8Array<ArrayBuffer>, ip: string | null): Promise<string> {
  return (await keyedHash(rateKey, rateAddress(ip))).slice(0, 32);
}
