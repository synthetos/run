import { enumValues, type Layout, type Schema } from './validate.ts';

// Independent arithmetic reference, separate from both DataView implementations.
function example(row: Layout): Buffer {
  const bytes = Buffer.alloc(1990);
  let size = row.length;
  bytes[0] = row.version;
  bytes[1] = row.id;
  for (const f of row.fields) {
    const v = f.example;
    if (f.type === 'tail' || f.type === 'bytes32') {
      const span = typeof v === 'string' ? Buffer.from(v) : Buffer.from(v as number[]);
      span.copy(bytes, f.offset);
      if (f.type === 'tail') size += span.length;
    } else if (Array.isArray(v)) {
      v.forEach((limb, i) => bytes.writeUInt32LE(limb, f.offset + 4 * i));
    } else if (f.type === 'i32') bytes.writeInt32LE(Number(v), f.offset);
    else bytes.writeUIntLE(Number(v), f.offset, f.type === 'u8' ? 1 : f.type === 'u16' ? 2 : 4);
  }
  return bytes.subarray(0, size);
}

function negative(f: Layout['fields'][number], schema: Schema) {
  if (f.type === 'tail' || f.type === 'bytes32') return null;
  const domain = f.enum === null ? null : enumValues(schema.enums, f.enum);
  const high = f.type === 'u8' ? 255 : f.type === 'u16' ? 65535 : f.type === 'i32' ? 2147483647 : 4294967295;
  if (f.reserved) return { reason: 'reserved', value: f.reserved };
  if (domain) {
    const members = new Set(domain);
    for (let value = f.min; value <= f.max; value++) {
      if (!members.has(value)) return { reason: 'enum', value };
    }
  }
  if (f.max < high) return { reason: 'bounds', value: f.max + 1 };
  if (f.min > (f.type === 'i32' ? -2147483648 : 0)) return { reason: 'bounds', value: f.min - 1 };
  return null;
}

function invalid(row: Layout, schema: Schema) {
  const bytes = example(row);
  const bad = (reason: string, data: Buffer, from: string = row.from) => ({ reason, from, hex: data.toString('hex') });
  const cases = [
    bad('direction', bytes, row.from === 'pc' ? 'phone' : 'pc'),
    bad('truncated', bytes.subarray(0, -1)),
    bad('trailing', Buffer.concat([bytes, Buffer.of(0)])),
    bad('version', Buffer.from(bytes).fill(0, 0, 1)),
    bad('id', Buffer.from(bytes).fill(0, 1, 2)),
  ];
  for (const f of row.fields) {
    const mutation = negative(f, schema);
    if (!mutation) continue;
    const fields = row.fields.map(field => {
      if (field !== f) return field;
      const value = mutation.value;
      return { ...field, example: value };
    });
    cases.push(bad(mutation.reason, example({ ...row, fields })));
  }
  return cases;
}

export function vectors(schema: Schema) {
  const valid = schema.records.map(row => ({
    from: row.from,
    value: { id: row.id, ...Object.fromEntries(row.fields.map(f => [f.name, f.example])) },
    hex: example(row).toString('hex'),
  }));
  return { valid, invalid: schema.records.flatMap(row => invalid(row, schema)) };
}
