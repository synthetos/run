/** Pure structured-clone parser tests. Nothing is posted to a worker or device. */
import fc from 'fast-check';
import * as old from '../../../test-fixtures/rpc-a16f520d.ts';
import * as current from '../src/machine-worker/rpc.ts';
import { expect, it } from 'vitest';
import { parseRequest, parseBaseRequest, REQUEST_KINDS } from '../src/machine-worker/rpc.ts';

type Fields = Record<string, unknown>;
const port = { usbVendorId: 1027, usbProductId: 24597, grantIndex: 0 };
const sha256 = 'a'.repeat(64);
const trusted = { boardId: 'id', sha256, dialect: 'tinyg-en', fb: 450, fbs: null, name: 'custom' };
const base = [
  ...['close', 'status', 'subscribe', 'transcript'].map(kind => ({ kind })),
  ...['feedhold', 'stopJob', 'spindleOffNow', 'ackFault', 'acknowledgeLost'].map(intent => ({ kind: 'intent', intent })),
  { kind: 'prepare', port }, { kind: 'read', tokens: ['x', 'y'] },
  { kind: 'settingWrite', key: 'x', value: -1, guard: { boardId: 'EN-1', epoch: 1, fb: 450.01, fbs: null, writeId: 0, expected: { x: 16000 } } },
  { kind: 'drift', epoch: 0 }, { kind: 'drift', epoch: 3, resolved: true },
];
const motion: Fields[] = [
  { op: 'jogRenew', owner: 'workspace', holdId: 'one' },
  ...['jogRelease', 'spindleOff', 'coolantOff', 'resume', 'clearAlarm', 'positionVerify',
    'clearTempOffset', 'probeRetest', 'probeCancel', 'probePlateOff'].map(op => ({ op })),
  ...['home', 'setPosition', 'tempOffset', 'setZero'].map(op => ({ op, axes: ['z', 'x'] })),
  ...['cw', 'ccw'].map(direction => ({ op: 'spindleOn', direction, rpm: 100 })),
  ...['mist', 'flood'].map(which => ({ op: 'coolantOn', which })),
  ...[null, 'asTyped', 'raise'].map(lowZ => ({ op: 'typedMove', line: 'G1 X1', lowZ, travel: lowZ })),
  ...[null, 0.2].map(distanceMm => ({ op: 'jog', ...(distanceMm === null ? { owner: 'workspace', holdId: 'one' } : {}), distanceMm, feed: 50, axes: { x: 1, y: -1 } })),
  { op: 'selectCoord', system: 1 }, { op: 'selectCoord', system: 6 },
  { op: 'goToZero', axes: ['a'], safeZ: 4 },
  { op: 'probeTouch', thicknessMm: 2, depthMm: 1, feed: 80 }, { op: 'probeStart', confirm: true },
];
const release = { kind: 'release', hv: 8, fb: 450, file: 'fw.hex' };
const begin = { op: 'begin', hex: ':00000001FF', sha256, settingsBackup: 'saved', baseline: null, recovery: false, source: release };
const flash: Fields[] = [
  ...['cancel', 'recover', 'reconnect', 'startFirmware', 'compare', 'restorePositionVerify',
    'switchCheckDone', 'dismiss'].map(op => ({ op })),
  begin, { ...begin, source: { kind: 'backup', boardId: 'id', fb: null }, settingsBackup: 'unreadable' },
  { ...begin, source: { kind: 'custom', confirmed: false, name: 'fw' }, recovery: true, baseline: { a: 0 } },
  { op: 'bootloaderHardware', hv: 8 }, { op: 'backupsSaved', sha256 },
  { op: 'lock', boardId: 'id', baseline: { x: 1, id: 'a' } },
];
const job: Fields[] = [
  { op: 'load', name: 'a', text: 'G0', c22: false },
  { op: 'start', breakpoints: [1], confirm: { spindle: true, travel: null, unhomed: false, workZero: true } },
  { op: 'override', channel: 'feed', percent: 10 }, { op: 'lineModeMemory', epoch: 0, remembered: null },
  { op: 'unload' }, { op: 'resume', skip: true, spindleRestart: false }, { op: 'breakpoints', lines: [1, 4] },
];

function checkFields(fields: Fields, wrap: (value: Fields) => Fields, optional: string[] = []): void {
  expect(parseRequest(wrap({ ...fields, unexpected: true }))).toBeNull();
  for (const key of Object.keys(fields)) {
    const shorter = { ...fields };
    delete shorter[key];
    if (!optional.includes(key)) expect(parseRequest(wrap(shorter)), key).toBeNull();
    expect(parseRequest(wrap({ ...fields, [key]: new Date(0) })), key).toBeNull();
  }
}

function accepted(input: Fields, expected: Fields, basic: boolean) {
  const result = parseRequest(input);
  expect(result).toStrictEqual(expected);
  expect(Object.isFrozen(result)).toBe(true);
  expect(parseBaseRequest(input)).toStrictEqual(basic ? expected : null);
}

it('covers every request kind and optional open fields', () => {
  expect(new Set([...base.map(r => r.kind), 'open', 'job', 'flash', 'motion'])).toEqual(new Set(REQUEST_KINDS));
  for (const fields of base) {
    const input = { v: 3, ...fields };
    accepted(input, input, true);
    checkFields(input, r => r, ['resolved']);
  }
  for (let mask = 0; mask < 16; mask++) {
    const input = { v: 3, kind: 'open', port, ...(mask & 1 ? { boardId: 'id' } : {}),
      ...(mask & 2 ? { previousSessionEnded: true } : {}), ...(mask & 4 ? { preparation: 1 } : {}),
      ...(mask & 8 ? { trusted: [trusted] } : {}) };
    accepted(input, { boardId: null, previousSessionEnded: false, ...input }, true);
    checkFields(input, r => r, ['boardId', 'previousSessionEnded', 'preparation', 'trusted']);
  }
});

for (const [kind, commands] of Object.entries({ motion, flash, job })) {
  for (const command of commands) {
    it(kind + ' ' + JSON.stringify(command), () => {
      const input = { v: 3, kind, command };
      accepted(input, input, kind === 'flash');
      checkFields(input, r => r);
      checkFields(command, value => ({ ...input, command: value }));
      if (command['source']) checkFields(command['source'] as Fields, source => ({ ...input, command: { ...command, source } }));
    });
  }
}

it('rejects invalid envelopes and base request values', () => {
  for (const value of [null, [], 1, Object.create(null), { kind: 'status', v: 4 }, { kind: 'other', v: 3 }]) {
    expect(parseRequest(value)).toBeNull();
  }
  for (const fields of [
    { kind: 'intent', intent: 'resume' }, { kind: 'read', tokens: [] }, { kind: 'read', tokens: [''] },
    { kind: 'read', tokens: Array(33).fill('a') }, { kind: 'read', tokens: ['a'.repeat(17)] },
    { kind: 'drift', epoch: -1 }, { kind: 'drift', epoch: 1, resolved: false },
    { kind: 'settingWrite', key: '', value: 1 }, { kind: 'settingWrite', key: 'x', value: Infinity },
  ]) expect(parseRequest({ v: 3, ...fields })).toBeNull();
  for (const patch of [{ boardId: '' }, { boardId: 'a'.repeat(65) }, { preparation: 0 }, { preparation: undefined },
    { trusted: [null] }, { trusted: Array(17).fill(trusted) }, { port: { ...port, grantIndex: -1 } }]) {
    expect(parseRequest({ v: 3, kind: 'open', port, ...patch })).toBeNull();
  }
});

it('rejects invalid motion values even with the expected keys', () => {
  const jog = { op: 'jog', feed: 1, distanceMm: 1 };
  const typed = { op: 'typedMove', line: '', lowZ: null, travel: null };
  for (const command of [
    ...[{}, { x: 0 }, { b: 1 }].map(axes => ({ ...jog, axes })),
    ...[[], ['x', 'x'], ['b']].map(axes => ({ op: 'home', axes })),
    ...[0, 7, 2.5].map(system => ({ op: 'selectCoord', system })),
    { op: 'probeStart', confirm: false }, { op: 'spindleOn', direction: 'other', rpm: 100 },
    { op: 'coolantOn', which: 'both' }, { ...typed, lowZ: 'other' },
    { ...typed, line: 'x'.repeat(255) }, { ...typed, travel: 'x'.repeat(1001) },
  ]) expect(parseRequest({ v: 3, kind: 'motion', command })).toBeNull();
});

it('rejects invalid flash sources, baselines and bounds', () => {
  for (const patch of [
    { hex: '' }, { hex: 'a'.repeat(2097153) }, { sha256: sha256.toUpperCase() }, { settingsBackup: null },
    { source: { ...release, file: '' } }, { source: { kind: 'custom', name: '', confirmed: true } },
    { source: { kind: 'backup', boardId: '', fb: null } }, { source: { kind: 'unknown' } },
    ...[{ 'A': 1 }, { x: Infinity }, { z: 'x'.repeat(65) }, { y: false }].map(baseline => ({ baseline })),
  ]) expect(parseRequest({ v: 3, kind: 'flash', command: { ...begin, ...patch } })).toBeNull();
});

function result(parse: (input: unknown) => unknown, input: unknown) {
  try {
    const value = parse(input);
    return { value, frozen: Object.isFrozen(value) };
  } catch (error) {
    return { thrown: error instanceof Error ? [error.name, error.message] : String(error) };
  }
}

function perturb(samples: Fields[]) {
  const field = fc.oneof(fc.jsonValue(), fc.constantFrom(undefined, NaN, Infinity, -0, 0, 1, 6, 7, true, false));
  return fc.constantFrom(...samples).chain(sample => fc.oneof(
    fc.constant(sample),
    fc.tuple(fc.constantFrom(...Object.keys(sample), 'unexpected'), field).map(([k, v]) => ({ ...sample, [k]: v })),
    fc.constantFrom(...Object.keys(sample)).map(k => {
      const copy = { ...sample };
      delete copy[k];
      return copy;
    }),
  ));
}

it('matches the original RPC parsers on generated envelopes, commands and malformed fields', () => {
  // Hold start and renewal now require identity. Compare all other shapes unchanged.
  const comparable = motion.filter(c => !('holdId' in c));
  const messages = [
    // settingWrite now requires the board binding absent in the reference version.
    ...base.filter(r => r.kind !== 'settingWrite'), { kind: 'open', port, trusted: [trusted], preparation: 1, boardId: 'id' },
    ...Object.entries({ motion: comparable, flash, job }).flatMap(([kind, commands]) => commands.map(command => ({ kind, command }))),
  ].map(fields => ({ v: 3, ...fields }));
  const inputs = fc.oneof(perturb(messages), fc.jsonValue(),
    fc.record({ v: fc.constant(3), kind: fc.constant('motion'), command: perturb(comparable) }),
    fc.record({ v: fc.constant(3), kind: fc.constant('flash'), command: perturb(flash) }));
  fc.assert(fc.property(inputs, input => {
    expect(result(current.parseRequest, input)).toStrictEqual(result(old.parseRequest, input));
    expect(result(current.parseBaseRequest, input)).toStrictEqual(result(old.parseBaseRequest, input));
  }), { seed: 160520, numRuns: 1200 });
});

const lock = { op: 'lock', boardId: 'id', baseline: {} };
function tokens(count: number) {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => ['k' + i, i]));
}

it.each([
  ['digest', { op: 'backupsSaved', sha256 }, [sha256.slice(1), sha256.toUpperCase(), 'g'.repeat(64)].map(sha256 => ({ op: 'backupsSaved', sha256 }))],
  ['recovery flag', begin, [0, 1, 'false'].map(recovery => ({ ...begin, recovery }))],
  ['lock fields', lock, [{ ...lock, recovery: false }]],
  ['hardware', { op: 'bootloaderHardware', hv: 1 }, [0, -1, 1.5].map(hv => ({ op: 'bootloaderHardware', hv }))],
  ['key', { ...lock, baseline: { abcdefgh: 0 } }, [{ ...lock, baseline: { abcdefghi: 0 } }]],
  ['count', { ...lock, baseline: tokens(1000) }, [{ ...lock, baseline: tokens(1001) }]],
  ['board', { ...lock, boardId: 'x'.repeat(64) }, [{ ...lock, boardId: 'x'.repeat(65) }]],
] as const)('checks the flash %s boundary', (_, valid, invalid) => {
  const flashRequest = (command: Fields) => ({ v: 3, kind: 'flash', command });
  expect(parseRequest(flashRequest(valid))).toStrictEqual(flashRequest(valid));
  for (const command of invalid) expect(parseRequest(flashRequest(command))).toBeNull();
});

it('rejects inherited property names as window intents in both worker parsers', () => {
  for (const intent of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
    const data = structuredClone({ v: 3, kind: 'intent', intent });
    expect(parseRequest(data)).toBeNull();
    expect(parseBaseRequest(data)).toBeNull();
  }
});

it('accepts exact image, typed line, travel, read and setting limits', () => {
  for (const fields of [
    { kind: 'flash', command: { ...begin, hex: 'a'.repeat(2 * 1024 * 1024) } },
    { kind: 'motion', command: { op: 'typedMove', line: 'x'.repeat(254), travel: 'x'.repeat(1000), lowZ: null } },
    { kind: 'read', tokens: Array<string>(32).fill('x'.repeat(16)) },
    { kind: 'settingWrite', key: 'x'.repeat(16), value: 1, guard: { boardId: 'EN-1', epoch: 1, fb: 450.01, fbs: null, writeId: 0, expected: { ['x'.repeat(16)]: 16000 } } },
  ]) expect(parseRequest({ v: 3, ...fields }), fields.kind).not.toBeNull();
});

it.each([NaN, Infinity, -Infinity])('refuses nonfinite motion fields (%s)', bad => {
  const probe = { op: 'probeTouch', thicknessMm: 2, depthMm: 1, feed: 80 };
  for (const command of [{ op: 'goToZero', axes: ['a'], safeZ: bad }, { op: 'spindleOn', direction: 'cw', rpm: bad },
    { ...probe, thicknessMm: bad }, { ...probe, depthMm: bad }, { ...probe, feed: bad }]) {
    expect(parseRequest({ v: 3, kind: 'motion', command })).toBeNull();
  }
});

it('accepts exact identifier, baseline and file limits but never the next character', () => {
  for (const extra of [0, 1]) {
    const id = 'a'.repeat(64 + extra);
    const commands = [
      { ...begin, baseline: { id } },
      { ...begin, source: { ...release, file: 'a'.repeat(100 + extra) } },
      { ...begin, source: { kind: 'custom', confirmed: true, name: 'a'.repeat(200 + extra) } },
    ];
    const requests = [{ v: 3, kind: 'open', port, boardId: id }, ...commands.map(command => ({ v: 3, kind: 'flash', command }))];
    for (const request of requests) expect(parseRequest(request) !== null, JSON.stringify(request)).toBe(extra === 0);
  }
});

it('takes independent frozen copies of home axes and read tokens', () => {
  const axes = ['x', 'z'];
  const tokens = ['sr'];
  const home = parseRequest({ v: 3, kind: 'motion', command: { op: 'home', axes } });
  const read = parseRequest({ v: 3, kind: 'read', tokens });
  if (home?.kind !== 'motion' || home.command.op !== 'home' || read?.kind !== 'read') throw new Error('valid requests refused');
  axes[0] = 'y';
  tokens[0] = 'fb';
  expect(home.command.axes).toEqual(['x', 'z']);
  expect(read.tokens).toEqual(['sr']);
  expect(Object.isFrozen(home.command.axes)).toBe(true);
  expect(Object.isFrozen(read.tokens)).toBe(true);
});

it.each(['toString', '__proto__', 'constructor', 'hasOwnProperty', 'valueOf'])('keeps %s out of worker intents', intent => {
  expect(parseRequest({ v: 3, kind: 'intent', intent })).toBeNull();
  for (const kind of ['motion', 'job', 'flash']) {
    expect(parseRequest({ v: 3, kind, command: { op: intent } })).toBeNull();
  }
});

it('changes only hold start and renewal to require a bounded workspace identity', () => {
  for (const command of motion.filter(c => 'holdId' in c)) {
    const envelope = (value: Fields) => ({ v: 3, kind: 'motion', command: value });
    const { owner, holdId, ...legacy } = command;
    expect(old.parseRequest(envelope(legacy))).not.toBeNull();
    expect(current.parseRequest(envelope(legacy))).toBeNull();
    expect(old.parseRequest(envelope(command))).toBeNull();
    expect(current.parseRequest(envelope(command))).not.toBeNull();
    for (const fields of [{ owner }, { holdId }, { owner: 'other', holdId }, { owner, holdId: 'a'.repeat(65) }, { owner, holdId: '' }]) {
      expect(current.parseRequest(envelope({ ...legacy, ...fields }))).toBeNull();
    }
  }
});
