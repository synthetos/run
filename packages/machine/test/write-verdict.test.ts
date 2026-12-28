/** Exact byte verdicts at the transport boundary, including overlaps between line grammars. */
import { expect, it, vi } from 'vitest';
import { PHASE_2_RELEASE } from '@synthetos/safety';
import { checkWrite, initialState } from '../src/index.ts';
import { Driver, EN_ANSWERS } from './sessionDriver.ts';
import { BYTE } from '@synthetos/protocol';
import { phase1WriteVerdict, type WriteContext, type WriteVerdict } from '../src/session/writePolicy.ts';

const base: WriteContext = { readable: token => token === 'sr' || token === 'posx', enqAllowed: false };
const motion = { motion: true };
const yes = (): boolean => true;
const no = (): boolean => false;
const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const refused = (reason: string): WriteVerdict => ({ ok: false, reason });
const never = (hex: string) => refused(`realtime byte 0x${hex} is never written in this release`);
type Case = [string, Partial<WriteContext>, WriteVerdict];

const singleBytes: [number, Partial<WriteContext>, WriteVerdict][] = [
  [BYTE.FEEDHOLD, {}, { ok: true, kind: 'feedhold' }],
  [BYTE.ENQ, {}, refused('ENQ is not allowed now (classified edge-next after a rev-2/3 footer only)')],
  [BYTE.ENQ, { enqAllowed: true }, { ok: true, kind: 'enq' }],
  [BYTE.FLUSH, {}, never('25')],
  [BYTE.FLUSH, motion, { ok: true, kind: 'flush' }],
  [BYTE.RESUME, {}, never('7e')],
  [BYTE.RESUME, motion, { ok: true, kind: 'resume' }],
  [BYTE.KILL, { kill: true }, never('04')],
  [BYTE.KILL, motion, never('04')],
  [BYTE.KILL, { ...motion, kill: true }, { ok: true, kind: 'kill' }],
  [BYTE.RESET, { ...motion, kill: true }, never('18')],
];

it.each(singleBytes)('checks realtime byte %i with %j', (byte, context, expected) => {
  expect(phase1WriteVerdict(Uint8Array.of(byte), { ...base, ...context })).toEqual(expected);
});

const boot = '{"boot":1}';
const mode = '{"rxm":1}';
const runtime = '{"rt":{"fi":12}}';
const report = '{jv:4}';
const setting = '{"xvm":123.50}';
const probe = 'G91 G38.2 Z-5 F25';
const zero = 'G10 L20 P1 Z12.6800';
const bootOnly = refused(`${boot} is written only by the firmware update, after its idle gate`);
const rtOnly = refused(`${JSON.stringify(runtime)} is not a job rt line the session is sending now`);
const unreadable = (token: string) => refused(`"${token}" is not readable now (not on the probe list or the dialect's read allowlist)`);
const probeOnly = (line: string) => refused(`${JSON.stringify(line)} is not the probe's own line in the step that sends it`);

const invalidShape = (line: string) => refused(`not a single-token GET: ${JSON.stringify(line + '\n')}`);
const lines: Case[] = [
  [boot, { jobLine: yes, settingWritable: yes }, bootOnly],
  [boot, { bootWritable: no }, bootOnly],
  [boot, { bootWritable: yes, jobLine: yes }, { ok: true, kind: 'boot' }],
  [mode, { jobLine: l => l === mode }, { ok: true, kind: 'job' }],
  [mode, { settingWritable: yes }, refused('the line-mode setting is not written in this release')],
  [mode, { lineModeWritable: no }, refused(`${JSON.stringify(mode)} is not the line-mode step the session is making now`)],
  [mode, { lineModeWritable: l => l === mode }, { ok: true, kind: 'lineMode' }],
  ['{"rt":{"fi":123}}', { jobRuntimeWritable: yes }, invalidShape('{"rt":{"fi":123}}')],
  ['{"abcdefghi":null}', { readable: yes }, invalidShape('{"abcdefghi":null}')],
  [runtime, {}, rtOnly],
  [runtime, { jobRuntimeWritable: no }, rtOnly],
  [runtime, { jobRuntimeWritable: l => l === runtime }, { ok: true, kind: 'jobRuntime' }],
  ['{"rt":null}', { readable: yes }, refused('report configuration is not allowed in this release')],
  [report, { reportWritable: no }, refused(`${JSON.stringify(report + '\n')} is not the report configuration step the session is making now`)],
  [report, { reportWritable: l => l === report }, { ok: true, kind: 'report' }],
  [setting, {}, refused('settings writes are not allowed in this release')],
  [setting, { settingWritable: no }, refused('"xvm" = 123.50 is not the settings write the session is making now')],
  [setting, { settingWritable: (token, value) => token === 'xvm' && value === 123.5 }, { ok: true, kind: 'setting', token: 'xvm' }],
  ['{sr:null}', {}, { ok: true, kind: 'get', token: 'sr' }],
  ['{sr:null}', { ...motion, readable: no, typedLine: yes }, unreadable('sr')],
  ['{"posx":null}', { ...motion, typedLine: yes }, { ok: true, kind: 'get', token: 'posx' }],
  ['{"clear":null}', {}, unreadable('clear')],
  ['{"clear":null}', motion, { ok: true, kind: 'motion', lineKind: 'clear' }],
  ['G21', { ...motion, typedLine: l => l === 'G21' }, { ok: true, kind: 'motion', lineKind: 'typed' }],
  ['G21', { ...motion, typedLine: no }, { ok: true, kind: 'motion', lineKind: 'units' }],
  [probe, motion, probeOnly(probe)],
  [zero, { ...motion, probeLine: no }, probeOnly(zero)],
  [probe, { ...motion, probeLine: l => l === probe }, { ok: true, kind: 'motion', lineKind: 'probe' }],
  [zero, { ...motion, probeLine: l => l === zero }, { ok: true, kind: 'motion', lineKind: 'probeZero' }],
];

it.each(lines)('checks LF-terminated %s with context %#', (line, context, expected) => {
  expect(phase1WriteVerdict(text(line + '\n'), { ...base, ...context })).toEqual(expected);
});

const invalidSize = (n: number) => refused(`a ${n}-byte write is not a GET, settings, report, motion or job line`);
const ascii = refused('a GET line is printable ASCII ending in LF');
const bounds: Case[] = [
  ['', {}, invalidSize(0)],
  ['G21', { ...motion, typedLine: yes, jobLine: yes }, refused('not a single-token GET: "G21"')],
  ['G21\r\n', { jobLine: yes }, ascii],
  ['G21\x7f\n', { jobLine: yes }, ascii],
  ['x'.repeat(32), {}, refused(`not a single-token GET: "${'x'.repeat(32)}"`)],
  ['x'.repeat(33), {}, refused('a 33-byte write is not a GET line')],
  ['x'.repeat(41), {}, invalidSize(41)],
  ['x'.repeat(63) + '\n', { ...motion, typedLine: yes }, { ok: true, kind: 'motion', lineKind: 'typed' }],
  ['x'.repeat(64) + '\n', motion, invalidSize(65)],
  ['x'.repeat(64) + '\n', { ...motion, typedLine: yes, jobLine: no }, refused('a 65-byte write is not a GET line or a motion line')],
  ['x'.repeat(255), { reportWritable: yes }, refused('a 255-byte write is not a GET line')],
  ['x'.repeat(256), { reportWritable: yes }, invalidSize(256)],
  ['x'.repeat(255) + '\n', { jobLine: yes }, { ok: true, kind: 'job' }],
  ['x'.repeat(256) + '\n', { jobLine: yes }, invalidSize(257)],
];

it.each(bounds)('checks raw byte boundary %#', (raw, context, expected) => {
  expect(phase1WriteVerdict(text(raw), { ...base, ...context })).toEqual(expected);
});

it('consults the job, GET and typed gates in order before falling back to motion grammar', () => {
  const jobLine = vi.fn(no);
  const readable = vi.fn(no);
  const typedLine = vi.fn(no);
  expect(phase1WriteVerdict(text('{"clear":null}\n'), { ...base, ...motion, jobLine, readable, typedLine }))
    .toEqual({ ok: true, kind: 'motion', lineKind: 'clear' });
  expect(jobLine).toHaveBeenCalledBefore(readable);
  expect(readable).toHaveBeenCalledBefore(typedLine);
});

function connected() {
  const d = new Driver();
  d.open();
  d.answer(EN_ANSWERS);
  return d.state;
}

it('reports a stopped typed move before the disconnected matrix denial', () => {
  expect(checkWrite(initialState(), connected(), PHASE_2_RELEASE, text('G0 X1\n'), 'motion', 'typedMove'))
    .toEqual({ kind: 'denied', reason: 'not written: the typed move was stopped or has ended' });
});

it('checks the matrix for a probe issuer on a kill but catches ended probe motion first', () => {
  const before = connected();
  const after = initialState();
  expect(checkWrite(after, before, PHASE_2_RELEASE, text(probe + '\n'), 'motion', 'probeZ'))
    .toEqual({ kind: 'denied', reason: 'not written: the probe was stopped or has ended' });
  expect(checkWrite(after, before, PHASE_2_RELEASE, Uint8Array.of(BYTE.KILL), 'kill', 'probeZ'))
    .toEqual({ kind: 'denied', reason: 'not written: the allow-matrix denies probeZ now (Only allowed while the machine is idle.)' });
});

it('uses jobRuntime as its own matrix intent without an issuer', () => {
  expect(checkWrite(initialState(), connected(), PHASE_2_RELEASE, text(runtime + '\n'), 'jobRuntime'))
    .toEqual({ kind: 'denied', reason: 'not written: the allow-matrix denies jobRuntime now (Not available in this release.)' });
});

it('counts the terminator in the 64-byte motion cap for jog and typed lines', () => {
  const jog = 'G21 G91 G1 X-1999.9999 Y-1999.9999 Z-1999.9999 A-1999.9999 F5000\n';
  for (const n of [64, 65]) {
    const bytes = new TextEncoder().encode(n === 64 ? jog.replace('X-', 'X') : jog);
    expect(bytes.length).toBe(n);
    const context = { ...base, motion: true, jobLine: () => false };
    for (const typed of [true, false]) {
      const verdict = phase1WriteVerdict(bytes, { ...context, typedLine: () => typed });
      if (n === 64) expect(verdict).toEqual({ ok: true, kind: 'motion', lineKind: typed ? 'typed' : 'jog' });
      else expect(verdict.ok).toBe(false);
    }
  }
});
