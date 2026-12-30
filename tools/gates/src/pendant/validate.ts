const limits = {
  bytes32: [32, 32, 32], tail: [0, 0, 1990],
  u8: [1, 0, 255], u16: [2, 0, 65535], i32: [4, -2147483648, 2147483647],
  u32: [4, 0, 4294967295], u64: [8, 0, 4294967295],
} as const;

type Enums = Record<string, Record<string, number>>;
interface Field {
  name: string;
  offset: number;
  type: keyof typeof limits;
  unit: string;
  min: number;
  max: number;
  enum: string | null;
  reserved: number;
  example: number | number[] | string;
}
export interface Layout {
  version: number;
  id: number;
  name: string;
  from: 'pc' | 'phone';
  class: 'state' | 'command' | 'stop' | 'session' | 'bulk';
  stream: string;
  length: number;
  fields: Field[];
}
export interface Schema {
  version: number;
  enums: Enums;
  records: Layout[];
}

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error(reason);
}

function object(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function shape(x: unknown, keys: string): void {
  const expected = keys.split(' ');
  check(object(x) && Object.keys(x).length === expected.length && expected.every(k => Object.hasOwn(x, k)),
    'missing or extra schema keys: ' + keys);
}

function name(value: unknown): boolean {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(value) && !Object.hasOwn(Object.prototype, value);
}

function integer(x: unknown, min: number, max: number): x is number {
  return typeof x === 'number' && Number.isInteger(x) && min <= x && x <= max;
}

function enums(input: unknown): asserts input is Enums {
  check(object(input), 'expected enum dictionary');
  for (const [key, map] of Object.entries(input)) {
    check(name(key) && object(map), 'invalid enum');
    const values = Object.values(map);
    check(values.length > 0 && new Set(values).size === values.length, 'empty or ambiguous enum ' + key);
    for (const [label, value] of Object.entries(map)) {
      check(name(label) && integer(value, 0, 4294967295), 'invalid enum member ' + key);
    }
  }
}

export function enumValues(symbols: Enums, key: string): number[] {
  const map = symbols[key];
  check(typeof key === 'string' && Object.hasOwn(symbols, key) && map, 'missing enum');
  return Object.values(map);
}

function checkBytes(f: Field): number {
  check(f.enum === null && f.reserved === 0, 'byte fields cannot have enums or masks');
  const v = f.example;
  if (f.type === 'tail' && f.unit === 'ascii-sdp') {
    check(typeof v === 'string' && !/[^\x20-\x7e\r\n]/u.test(v), 'invalid SDP alphabet');
    return v.length;
  }
  if (f.type === 'tail' && f.unit === 'utf8') {
    check(typeof v === 'string' && !v.startsWith('\ufeff') && !/[\p{Cc}\p{Cs}]/u.test(v), 'invalid text');
    return Buffer.byteLength(v);
  }
  check(f.unit === 'bytes' && Array.isArray(v) && v.every(b => integer(b, 0, 255)), 'invalid bytes');
  return v.length;
}

function checkTail(row: Layout, f: Field): void {
  const size = row.fields.at(-2);
  check(row.fields.at(-1) === f && size?.type === 'u16' && size.enum === null && size.reserved === 0 &&
    size.unit === 'bytes' && size.min === f.min && size.max === f.max, 'tail requires matching u16 byte length');
  check(f.offset + f.max <= 1990 && checkBytes(f) === size.example, 'incorrect tail size');
}

function field(f: Field, offset: number, symbols: Enums): number {
  shape(f, 'enum example max min name offset reserved type unit');
  check(name(f.name) && f.name !== 'id' && (name(f.unit) || (f.type === 'tail' && f.unit === 'ascii-sdp')),
    'invalid field name or unit');
  check(typeof f.type === 'string' && Object.hasOwn(limits, f.type), 'unknown field type');
  const [width, low, high] = limits[f.type];
  check(f.offset === offset, 'gap or overlap at ' + f.name);
  check(integer(f.min, low, high) && integer(f.max, f.min, high), 'invalid bounds at ' + f.name);
  check(integer(f.reserved, 0, low < 0 ? 0 : high), 'invalid reserved mask');
  if (f.type === 'bytes32') {
    check(checkBytes(f) === 32, 'expected 32 bytes');
    return offset + width;
  }
  if (f.type === 'tail') return offset;
  checkNumber(f, symbols, high);
  return offset + width;
}

function checkNumber(f: Field, symbols: Enums, high: number) {
  const allowed = (v: unknown) => integer(v, f.min, f.max) && (v & f.reserved) === 0;
  if (f.type === 'u64') {
    check(f.min === 0 && f.max === high && f.reserved === 0, 'u64 requires full-range limbs');
    check(f.enum === null && Array.isArray(f.example) && f.example.length === 2 && f.example.every(allowed), 'bad limbs');
  } else {
    check(allowed(f.example), 'invalid example at ' + f.name);
    if (f.enum !== null) {
      const values = enumValues(symbols, f.enum);
      check(values.every(allowed) && values.some(v => v === f.example), 'enum outside field domain');
    }
  }
}

function direction(row: Layout): void {
  for (const [id, label, kind] of [[66, 'StopAck', 'stop'], [67, 'CmdResult', 'command']] as const) {
    if (row.id === id || row.name === label) {
      check(row.id === id && row.name === label && row.from === 'pc' && row.class === kind, 'invalid reply');
      return;
    }
  }
  if (row.class === 'stop' || row.class === 'command') check(row.from === 'phone', 'invalid request sender');
}

function record(row: Layout, schema: Schema) {
  shape(row, 'class fields from id length name stream version');
  check(integer(row.id, 1, 255) && row.version === schema.version, 'invalid header');
  check(name(row.name) && name(row.stream), 'invalid record or stream');
  check(row.from === 'pc' || row.from === 'phone', 'unknown sender');
  check(['state', 'command', 'stop', 'session', 'bulk'].includes(row.class), 'unknown class');
  direction(row);
  check(Array.isArray(row.fields) && row.fields.length > 0, 'empty layout');
  let offset = 2;
  const names = new Set<string>();
  for (const f of row.fields) {
    offset = field(f, offset, schema.enums);
    if (f.type === 'tail') checkTail(row, f);
    check(!names.has(f.name), 'duplicate field');
    names.add(f.name);
  }
  check(row.length === offset && offset <= 1990, 'incorrect record length');
}

export function validate(input: unknown): Schema {
  shape(input, 'enums records version');
  const schema = input as Schema;
  check(integer(schema.version, 1, 255), 'invalid version');
  enums(schema.enums);
  check(Array.isArray(schema.records) && schema.records.length > 0, 'no records');
  const ids = new Set<number>();
  const names = new Set<string>();
  for (const row of schema.records) {
    record(row, schema);
    const qualified = row.from + '.' + row.name;
    check(!ids.has(row.id) && !names.has(qualified), 'duplicate record');
    ids.add(row.id);
    names.add(qualified);
  }
  return schema;
}
