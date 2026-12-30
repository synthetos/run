// Pure JobInfo field construction only. No session or worker integration.
export function jobName(path: string) {
  const base = path.slice(1 + Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')));
  let name = '';
  let length = 0;
  const encoder = new TextEncoder();
  for (const point of base) {
    if (/[\p{Cc}\p{Cs}\u200e\u200f\u2028-\u202e\u2066-\u2069]/u.test(point)) continue;
    if (!length && point === '\ufeff') continue;
    const size = encoder.encode(point).length;
    if (length + size > 64) return { name, length, flags: 1 };
    name += point;
    length += size;
  }
  return { name, length, flags: 0 };
}
