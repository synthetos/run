/** A cut past travel from a zero that was set: the card does not call that zero done, and leads to its system (RW-1). */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { blockedZero } from '../src/workspace/blockedZero.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { SEED_JOB } from '../src/workspace/jobModel.ts';
import { jobStep } from '../src/workspace/jobWorkflow.ts';
import { PlacePanel } from '../src/workspace/views/PlacePanel.ts';
import { zeroAsk } from '../src/workspace/zeroCard.ts';
import { systemOffered, zeroComesNext } from '../src/workspace/zeroSystem.ts';
import { job as jobAt } from './jobFixtures.ts';
import { snap, type Snapshot } from './runMotionHarness.ts';

const TWO = 'G21 G90 G54\nG0 Z5\nG1 X5 F600\nG55\nG1 X9\nG53 G0 Z0\nM30\n';
const HERE = { x: 1, y: 2, z: 3 };
const BOTH = { 1: HERE, 2: HERE };
const LIMIT = 'Z would reach machine 65 mm, beyond its travel limit of 60 mm';
const read = (value: object) => ({ value, status: 0, at: 1 });

function open(text: string) {
  const bytes = new TextEncoder().encode(text);
  const preview = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result;
  currentFile.value = { name: 'a.nc', bytes, preview };
  return preview;
}

/** The check of the open file stopped it at `line`; null: it fits. */
function checked(line: number | null, message = LIMIT): Snapshot['job'] {
  const base = jobAt();
  const hash = currentFile.value!.preview!.hash;
  if (line === null) return { ...base, hash } as Snapshot['job'];
  return { ...base, hash, phase: 'blocked', report: { ...base.report!, blocked: true, counts: { block: 1, warn: 0, change: 0, info: 0 },
    blocks: [{ line, message, rule: 'outside' }], travel: { block: { kind: 'outside', line, text: `line ${line}: ${message}` }, confirm: null } } } as Snapshot['job'];
}

/** The board in `coor` (1 = G54), homed, with `workZeros` set here. */
function board(coor: number, workZeros: object, job: Snapshot['job']): Snapshot {
  const s = snap();
  return snap({
    live: { ...s.live, coor, pos: { x: 0, y: 0, z: 0 }, mpo: HERE }, missingSwitchAxes: [], job,
    values: { ofs: read(HERE), g54: read(HERE), g55: read(HERE), g92: read({ x: 0, y: 0, z: 0 }) },
    notices: { ...s.notices, workZeros },
  } as Partial<Snapshot>);
}

const card = (s: Snapshot, travel: string | null = null) => renderToString(h(PlacePanel, { job: SEED_JOB, edit: () => {}, advanced: false, travel, ask: zeroAsk(s, null) }));

beforeEach(() => { jobStep.value = 'zero'; open(TWO); });
afterEach(() => { jobStep.value = 'file'; currentFile.value = null; });

describe('a file with two zeros, one of them too high (RW-1)', () => {
  it('the button leads to the system of the blocked line, zeroed or not', () => {
    const s = board(2, BOTH, checked(2));
    expect(systemOffered(s)).toBe('G54');
    expect(card(s)).toMatch(/Select G54 first\..*Jog the tool/);
    expect(zeroComesNext(s, null)).toBe(true);
  });

  it('there the card asks for a new zero and says why', () => {
    const s = board(1, BOTH, checked(2));
    expect(systemOffered(s)).toBeNull();
    const html = card(s, `Travel: line 2: ${LIMIT}`);
    expect(html).toContain('Jog the tool');
    expect(html.match(/beyond its travel limit/g)).toHaveLength(1);
    expect(html.indexOf('beyond its travel limit')).toBeLessThan(html.indexOf('Jog the tool'));
    expect(zeroComesNext(s, null)).toBe(true);
  });

  it('there no other system is offered, also while that one has no zero yet (ZW-2)', () => {
    const s = board(1, { 1: HERE }, checked(2));
    expect(systemOffered(s)).toBeNull();
    expect(card(s)).not.toContain('Select G55 first');
    expect(zeroComesNext(s, null)).toBe(true);
  });

  it('elsewhere a zero that is still missing comes before that', () => {
    expect(systemOffered(board(1, { 1: HERE }, checked(5)))).toBe('G55');
    expect(systemOffered(board(1, { 1: HERE }, checked(null)))).toBe('G55');
    expect(systemOffered(board(2, { 1: HERE }, checked(2)))).toBeNull();
  });

  it('a first part without a system: a cut of the named part leads to the file, one of the first part to its zero', () => {
    open(TWO.replace(' G54', ''));
    const named = card(board(1, { 1: HERE }, checked(5)), `Travel: line 5: ${LIMIT}`);
    expect(named).toContain('Write G54 at the start');
    expect(named).not.toContain('Jog the tool');
    const first = card(board(1, { 1: HERE }, checked(2)));
    expect(first).toContain('Jog the tool');
    expect(first).not.toContain('Write G54');
  });

  it('once every move fits nothing is asked any more', () => {
    const s = board(2, BOTH, checked(null));
    expect(systemOffered(s)).toBeNull();
    expect(zeroComesNext(s, null)).toBe(false);
  });
});

it('a file that moves its own zero (G92): the card asks for a new one, not "set here" (RW-4)', () => {
  open('G21 G90\nG92 X0 Y0 Z0\nG0 Z5\nG1 X5 F600\nG92.1\nM30\n');
  const s = board(1, { 1: HERE }, checked(3));
  expect(zeroAsk(s, null)).toEqual({ select: null, systems: [], press: 'here', stops: true, unnamed: null });
  expect(card(s)).toContain('Jog the tool');
  expect(zeroComesNext(s, null)).toBe(true);
  expect(zeroComesNext(board(1, { 1: HERE }, checked(null)), null)).toBe(false);
});

describe('when the zero is the reason', () => {
  const of = (line: number | null, message?: string) => blockedZero(checked(line, message), currentFile.value!.preview);

  it('a cut in X, Y or Z, with the system of its line', () => {
    expect(of(2)).toEqual({ system: 'G54' });
    expect(of(5, 'X would reach machine 900 mm, beyond its travel limit of 300 mm')).toEqual({ system: 'G55' });
  });

  it('not a move in machine coordinates, not another axis, not another file, not a file that fits', () => {
    expect(of(6)).toBeNull();
    expect(of(2, 'A would reach machine 900 °, beyond its travel limit of 360 °')).toBeNull();
    expect(blockedZero(checked(2), { ...currentFile.value!.preview!, hash: 'other' })).toBeNull();
    expect(of(null)).toBeNull();
    expect(blockedZero(null, currentFile.value!.preview)).toBeNull();
  });
});
