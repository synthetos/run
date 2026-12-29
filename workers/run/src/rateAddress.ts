/**
 * The edge address a rate limit counts, and its keyed hashes (used by the sign-in start limit, authLogin.ts).
 *
 * An IPv4 address counts as itself. An IPv6 address counts as its /64: one subscriber usually holds a whole /64 or
 * more, so counting full IPv6 addresses lets one client rotate past any per-address limit. Many hold a /56 or a /48,
 * so an IPv6 request also takes a coarser count for its /48, at a caller-chosen factor times the limit (rateNetwork,
 * addressBuckets), counted only for requests the /64 count admitted (AuthStore.countRate). An
 * IPv4-mapped address (::ffff:0:0/96) and a 6to4 address (2002::/16, whose /48 every public IPv4 address owns) count
 * as the IPv4 address they embed, with no coarser count.
 *
 * A missing address is `unknown`; anything else that does not parse as one address is `unparsed`. Each is one count
 * shared by every such request, so an odd spelling fails closed: it never gets a count of its own. Cloudflare sets
 * CF-Connecting-IP itself in canonical form, so in practice neither is seen.
 *
 * Only keyed hashes of the counted parts are ever stored (addressBuckets), never the address.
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

const dotted = (hi: number, lo: number): string => [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');

/** The IPv4 address an IPv6 address embeds (IPv4-mapped or 6to4), or null. */
function embeddedIpv4(g: readonly number[]): string | null {
  const [g0, g1 = 0, g2 = 0, g3, g4, g5, g6 = 0, g7 = 0] = g;
  if (g0 === 0x2002) return dotted(g1, g2);
  return g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff ? dotted(g6, g7) : null;
}

type Parsed = { kind: 'v4'; address: string } | { kind: 'v6'; groups: number[] } | { kind: 'none'; name: string };

function parse(ip: string | null): Parsed {
  if (ip === null || ip === '') return { kind: 'none', name: 'unknown' };
  const octets = ipv4Octets(ip);
  if (octets !== null) return { kind: 'v4', address: octets.join('.') };
  const groups = ipv6Groups(ip);
  if (groups === null) return { kind: 'none', name: 'unparsed' };
  const v4 = embeddedIpv4(groups);
  return v4 === null ? { kind: 'v6', groups } : { kind: 'v4', address: v4 };
}

const prefix = (groups: readonly number[], count: number): string => groups.slice(0, count).map((n) => n.toString(16)).join(':');

/** The part of an edge address one rate-limit count covers: IPv4 as is, IPv6 as its /64. */
export function rateAddress(ip: string | null): string {
  const p = parse(ip);
  if (p.kind === 'v4') return p.address;
  return p.kind === 'v6' ? `${prefix(p.groups, 4)}::/64` : p.name;
}

/** The coarser network an IPv6 address also counts in (its /48), or null where rateAddress already covers it. */
export function rateNetwork(ip: string | null): string | null {
  const p = parse(ip);
  return p.kind === 'v6' ? `${prefix(p.groups, 3)}::/48` : null;
}

/** One count a request takes: a keyed hash (32 hex characters) for the bucket name, and that count's limit. */
export interface RateBucket {
  readonly key: string;
  readonly limit: number;
}

/**
 * The counts a request from `ip` takes, finest first (AuthStore.countRate counts them in that order): its address at
 * `limit` and, for IPv6, its /48 at `factor` × `limit`. Each caller names its factor (LOGIN_NETWORK_FACTOR,
 * PENDANT_NETWORK_FACTOR).
 */
export async function addressBuckets(rateKey: Uint8Array<ArrayBuffer>, ip: string | null, limit: number, factor: number): Promise<RateBucket[]> {
  const key = async (part: string): Promise<string> => (await keyedHash(rateKey, part)).slice(0, 32);
  const buckets: RateBucket[] = [{ key: await key(rateAddress(ip)), limit }];
  const network = rateNetwork(ip);
  if (network !== null) buckets.push({ key: await key(network), limit: limit * factor });
  return buckets;
}
