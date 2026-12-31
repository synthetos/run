import { decodeStructure, encode, recordSize } from './index.ts';

type RecordV2 = NonNullable<ReturnType<typeof decodeStructure>>;
export type Context = {
  from: string;
  channel: 'rt' | 'cmd' | 'bulk' | 'relay';
  features: number;
  axes: number;
};
export const buckets = [64, 128, 256, 1024, 1990] as const;
const bucket = (size: number) => buckets.find(b => b >= size);

function enabled(c: Context, record: RecordV2) {
  const { id, action } = record;
  if (id === 74) return (c.features & 32) !== 0;
  if (id === 37 || id === 84) return (c.features & 4) !== 0;
  if (id >= 32 || (c.features & 1) !== 0) return true;
  return id === 1 || (id === 4 && (action === 1 || action === 4));
}

function realtime(phone: boolean, ids: number[]) {
  if (!phone) return new Set(ids).size === ids.length &&
    (!ids.includes(74) || ids[ids.indexOf(74)+1] === 65) &&
    ids.every(id => [64,65,68,69,70,71,72,74].includes(id));
  return ids.filter(id => [1,2,3].includes(id)).length === 1 &&
    ids.filter(id => id !== 5).length === 1 && ids.length <= 2;
}

function command(phone: boolean, ids: number[]) {
  const count = (n: number) => ids.filter(id => id === n).length;
  if (phone) return ids.every(id => [6,16,18,19,21].includes(id)) &&
    count(6) <= 4 && ids.length - count(6) <= 4;
  return ids.every(id => [67,68,70,71,72].includes(id)) &&
    count(67) <= 4 && count(70) <= 4 && count(68) <= 1 && count(71) <= 1 && count(72) <= 1;
}

function allowed(c: Context, records: RecordV2[]) {
  if (!['rt', 'cmd', 'bulk', 'relay'].includes(c.channel)) return false;
  if (!records.length || !records.every(r => enabled(c, r))) return false;
  const ids = records.map(r => r.id);
  const phone = c.from === 'phone';
  if (ids.length === 1 && ids.some(id => [4,17,66].includes(id) ||
    (id >= 32 && id <= 37) || id >= 80)) return true;
  return ((c.channel === 'rt' || c.channel === 'relay') && realtime(phone, ids)) ||
    ((c.channel === 'cmd' || c.channel === 'relay') && command(phone, ids));
}

// Never expose a partial batch. Validate padding and the cross-record rules first.
export function unpack(c: Context, bytes: Uint8Array): RecordV2[] | null {
  const records: RecordV2[] = [];
  let at = 0;
  while (at < bytes.length && bytes[at] !== 0) {
    if (records.length === 16) return null;
    const size = recordSize(bytes.subarray(at));
    const record = decodeStructure(c.from, bytes.subarray(at, at + size));
    if (!record) return null;
    records.push(record);
    at += size;
  }
  if (bucket(at) !== bytes.length || bytes.subarray(at).some(b => b !== 0)) return null;
  return allowed(c, records) ? records : null;
}

export function pack(c: Context, input: readonly unknown[]) {
  if (!input.length || input.length > 16) return null;
  const out = new Uint8Array(1990);
  let at = 0;
  for (const value of input) {
    const bytes = encode(c.from, value, c.axes);
    if (!bytes || at + bytes.length > out.length) return null;
    out.set(bytes, at);
    at += bytes.length;
  }
  const plain = out.slice(0, bucket(at));
  return unpack(c, plain) ? plain : null;
}
