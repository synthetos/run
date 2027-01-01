import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { generate, source } from '../src/pendant/generate.ts';

it('does not emit reserved IDs or wrong sender blocks', () => {
  for (const [id, from] of [[1, 'pc'], [64, 'phone'], [97, 'pc'], [240, 'phone'], [20, 'phone']]) {
    const schema = validate(source());
    const first = schema.records[0];
    expect(() => generate({ ...schema, records: [{ ...first, id, from }] })).toThrow();
  }
});
import { validate } from '../src/pendant/validate.ts';
import { vectors } from '../src/pendant/vectors.ts';

const examples = () => validate(JSON.parse(readFileSync(new URL('pendantExamples.json', import.meta.url), 'utf8')));

// Independent transcription of the selected §3.6 revision 2 rows. A tail
// contributes its byte bounds, alongside the fixed length and field offsets.
it('matches every shared row to the reviewed subset of the design table', () => {
  const schema = validate(source());
  const rows = schema.records.map(r => {
    const fields = r.fields.map(f => f.name + '@' + f.offset + (f.type === 'tail' ? '+' + f.min + '..' + f.max : ''));
    return [r.id, r.name, r.from, r.class, r.stream, r.length, ...fields].join(' ');
  });
  expect(rows).toEqual([
    '1 Keep phone state keep 16 probe@2 tickSeq@4 challenge@8',
    '2 Hold phone state gesture 29 probe@2 tickSeq@4 challenge@8 machine@16 gesture@20 dir@24 feed@25',
    '3 Wheel phone state gesture 30 probe@2 tickSeq@4 challenge@8 machine@16 gesture@20 count@24 axis@28 step@29',
    '4 Stop phone stop stop 15 opId@2 action@6 target@7 machine@11',
    '5 Override phone state override 25 seq@2 tickSeq@6 challenge@10 machine@18 which@22 percent@23',
    '6 CmdQuery phone command receipt 6 cmdId@2',
    '16 Arm phone command command 26 cmdId@2 tickSeq@6 challenge@10 machine@18 grantGen@22',
    '17 Disarm phone stop disarm 7 armId@2 reason@6',
    '18 Step phone command command 31 cmdId@2 tickSeq@6 challenge@10 machine@18 dir@22 distance@23 feed@27',
    '19 SetZero phone command command 27 cmdId@2 tickSeq@6 challenge@10 machine@18 revision@22 axes@26',
    '21 Resume phone command command 26 cmdId@2 tickSeq@6 challenge@10 machine@18 jobRun@22',
    '32 SasReveal phone session session 34 nonce@2',
    '33 PendantPairConfirm phone session session 3 answer@2',
    '34 PairStoredAck phone session session 3 ok@2',
    '35 Hello phone session session 4 probe@2',
    '36 PendantClose phone session session 3 reason@2',
    '37 PendantSignal phone session signal 9 negotiation@2 kind@4 part@5 parts@6 length@7 text@9+0..1800',
    '64 Tick pc state tick 16 tickSeq@2 challenge@6 probe@14',
    '65 Status pc state status 54 seq@2 probe@6 revision@8 machine@12 state@16 trust@17 posAge@18 links@20 gate@21 ' +
      'valid@22 x@24 y@28 z@32 feed@36 override@40 jobRun@42 progress@46 gesture@48 outputs@52 homed@53',
    '66 StopAck pc stop stop 8 opId@2 phase@6 applied@7',
    '67 CmdResult pc command receipt 9 cmdId@2 result@6 reason@7',
    '68 Grants pc state grants 33 gen@2 caps@6 capX@10 capY@14 capZ@18 stepMax@22 wheelSteps@26 holdMs@27 maxHold@29 armIdle@31',
    '69 WheelNote pc state gesture 10 gesture@2 dropped@6',
    '70 Event pc state event 12 seq@2 code@6 arg@8',
    '71 MachineInfo pc state info 46 seq@2 machine@6 axes@10 limitsKnown@11 units@12 lagMs@13 staleMs@15 ' +
      'minX@17 maxX@21 minY@25 maxY@29 minZ@33 maxZ@37 spindle@41 spindleControl@42 coolant@43 length@44 name@46+0..48',
    '72 JobInfo pc state job 17 seq@2 machine@6 jobRun@10 flags@14 length@15 name@17+0..64',
    '74 StopKind pc state status 11 statusSeq@2 kind@6 tool@7',
    '80 PcPairConfirm pc session session 3 answer@2',
    '81 PairStored pc session session 4 length@2 pcName@4+1..48',
    '82 SessionConfirmed pc session session 6 n@2',
    '83 PcClose pc session session 3 reason@2',
    '84 PcSignal pc session signal 9 negotiation@2 kind@4 part@5 parts@6 length@7 text@9+0..1800',
  ]);
});

it('keeps illustrative scalar and bulk examples outside the shared catalogue', () => {
  expect(vectors(examples()).valid.map(v => v.hex)).toEqual([
    '02f0020300f6fffffffeffffff', '02f178563412efcdab9001', '02f2341201', '02f3341202', '0261010000000000020000ff',
  ]);
  const schema = validate(source());
  expect(schema.records.some(row => row.id >= 240 || row.id === 97)).toBe(false);
});

it.each([{ min: 1 }, { max: 0xfffffffe }, { reserved: 1 }])('rejects constrained u64 limbs %j', patch => {
  const schema = validate(source());
  for (const f of schema.records.flatMap(row => row.fields)) {
    if (f.type === 'u64') Object.assign(f, { example: [2, 2] }, patch);
  }
  expect(() => validate(schema)).toThrow(/full-range/);
});

it('covers signed lower bounds in generated negatives', () => {
  const schema = examples();
  for (const field of schema.records.flatMap(row => row.fields)) {
    if (field.type === 'i32') field.max = 2147483647;
  }
  const bad = vectors(validate(schema)).invalid;
  expect(bad.some(v => v.hex.startsWith('02f00203007f7be1ff'))).toBe(true);
});

it('qualifies same-named records by direction while retaining global id uniqueness', () => {
  const schema = validate(source());
  const row = schema.records[0];
  if (!row) throw new Error();
  const opposite = { ...row, from: 'pc', id: 88 };
  expect(validate({ ...schema, records: [row, opposite] }).records).toHaveLength(2);
  expect(() => validate({ ...schema, records: [row, { ...opposite, id: row.id }] })).toThrow();
  for (const label of ['PairConfirm', 'Close', 'Signal']) {
    expect(schema.records.filter(r => r.name.endsWith(label)).map(r => r.name)).toEqual(['Pendant' + label, 'Pc' + label]);
  }
});

it('keeps shared data files inside the review line limit', () => {
  const raw = readFileSync(new URL('../src/pendant/schema.json', import.meta.url), 'utf8');
  expect(raw.trimEnd().split('\n').length).toBeLessThanOrEqual(400);
  for (const body of generate().values()) expect(body.trimEnd().split('\n').length).toBeLessThanOrEqual(400);
});

it('requires canonical JSON so duplicate keys cannot disappear during parsing', () => {
  const raw = readFileSync(new URL('../src/pendant/schema.json', import.meta.url), 'utf8');
  const schema = validate(source());
  const rows = schema.records.map(({ fields, ...header }) => {
    const members = fields.map(f => '      ' + JSON.stringify(f)).join(',\n');
    return '    ' + JSON.stringify(header).slice(0, -1) + ',"fields":[\n' + members + '\n    ]}';
  });
  const canonical = `{\n  "version": ${schema.version},\n  "enums": ${JSON.stringify(schema.enums)},\n  "records": [\n${rows.join(',\n')}\n  ]\n}\n`;
  expect(raw).toBe(canonical);
});

it('takes the state checks from the named schema records and stop actions in both codecs', () => {
  const schema = validate(source());
  const actions = schema.enums.StopAction;
  if (!actions) throw new Error();
  Object.assign(actions, { StopJob: 3, JogRelease: 4 });
  for (const row of schema.records) {
    if (row.id === 4 || row.id === 5) row.id = 9 - row.id;
    if (row.id === 64 || row.id === 65) row.id = 129 - row.id;
  }
  const files = [...generate(schema)];
  for (const suffix of ['/src/index.ts', '/dart/codec.dart']) {
    const code = files.find(([url]) => url.pathname.endsWith(suffix))?.[1];
    const state = code?.split('checkState(')[1];
    expect(state).toMatch(/={2,3}\s*5\b/);
    expect(state).toMatch(/!={1,2}\s*64\b/);
    expect(state).toContain('[3,5,6]');
  }
  const withoutStatus = schema.records.filter(row => row.name !== 'Status');
  expect(() => generate({ ...schema, records: withoutStatus })).toThrow('missing record: Status');
  delete actions.StopJob;
  expect(() => generate(schema)).toThrow('missing stop action: StopJob');
});

it('regenerates the exact checked-in TS, Dart snapshot and neutral vectors', () => {
  const artifacts = generate();
  expect(artifacts.size).toBe(6);
  const doc = Array.from(artifacts).find(([url]) => url.pathname.endsWith('/docs/pendant/wire-v2.md'))?.[1];
  expect(doc).toContain('StopAck');
  expect(doc).toContain('0xfe00');
  expect(doc).toContain('Disarmed');
  expect(doc).toContain('ascii-sdp');
  expect(doc).toContain('axes bits 3, 4, 5 are reserved for A, B, C, in that order; v1 senders set them to 0');
  for (const [url, body] of artifacts) expect(readFileSync(url, 'utf8')).toBe(body);
});

it('rejects missing or duplicate record metadata', () => {
  const schema = validate(source());
  const first = schema.records[0];
  if (!first) throw new Error();
  for (const patch of [{ id: 0 }, { name: '!' }, { from: '' }, { class: 'none' }, { stream: '' },
    { length: first.length + 1 }, { version: 3 }, { fields: [] }]) {
    expect(() => validate({ ...schema, records: [{ ...first, ...patch }] })).toThrow();
  }
  expect(() => validate({ ...schema, records: [first, first] })).toThrow();
  expect(() => validate({ ...schema, records: [first, { ...first, id: 88 }] })).toThrow();
  expect(() => validate({ ...schema, records: [first, { ...first, name: 'Other' }] })).toThrow();
});

it('rejects malformed fields, gaps, overlap, open enums and impossible ranges', () => {
  const schema = examples();
  const first = schema.records[0];
  if (!first) throw new Error();
  for (const patch of [{ offset: 1 }, { offset: 3 }, { type: 'float' }, { min: -1 }, { max: 256 },
    { min: 5, max: 2 }, { unit: '' }, { enum: 'Missing' }, { reserved: 256 }, { extra: 0 }, { name: 'id' }]) {
    const fields = first.fields.map((f, i) => i === 0 ? { ...f, ...patch } : f);
    expect(() => validate({ ...schema, records: [{ ...first, fields }] })).toThrow();
  }
  for (const values of [{}, { A: 0, B: 0 }, { A: 999 }, { A: -1 }]) {
    expect(() => validate({ ...schema, enums: { ...schema.enums, State: values } })).toThrow();
  }
});
