/** The Zero card, the button under Position and the Run row for a file with more than one zero, and what comes before a press. */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { SEED_JOB } from '../src/workspace/jobModel.ts';
import { jobStep } from '../src/workspace/jobWorkflow.ts';
import { createWorkspaceModel, type LiveActions } from '../src/workspace/model.ts';
import { systemAtLine } from '../src/workspace/run/lineSystem.ts';
import { PlacePanel } from '../src/workspace/views/PlacePanel.ts';
import { PositionPanel } from '../src/workspace/views/RunView.tsx';
import { PRESS_HERE, systemsText, zeroAsk, type ZeroAsk } from '../src/workspace/zeroCard.ts';
import { systemOffered, zeroComesNext } from '../src/workspace/zeroSystem.ts';
import { snap, view, type Snapshot } from './runMotionHarness.ts';

const TWO = 'G21 G90 G54\nG0 X0 Y0\nG1 X5 F600\nG55 (not G56)\nG1 X9\nM30\n';
const ONE = 'G21 G90 G55\nG1 X5 F600\nM30\n';
const HERE = { x: 1, y: 2, z: 3 };
const read = (value: object) => ({ value, status: 0, at: 1 });

function open(text: string) {
  const bytes = new TextEncoder().encode(text);
  const preview = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result;
  currentFile.value = { name: 'a.nc', bytes, preview };
  return preview;
}

/** The board in `coor` (1 = G54), its zeros read, and those of `workZeros` set on this connection. */
function board(coor: number, workZeros: object = {}): Snapshot {
  const s = snap();
  return snap({
    live: { ...s.live, coor, pos: { x: 0, y: 0, z: 0 }, mpo: HERE },
    values: { ofs: read(HERE), g54: read(HERE), g55: read(HERE), g56: read(HERE), g92: read({ x: 0, y: 0, z: 0 }) },
    notices: { ...s.notices, workZeros },
  });
}

const card = (ask: ZeroAsk) => renderToString(h(PlacePanel, { job: SEED_JOB, edit: () => {}, advanced: false, travel: null, ask }));

function position(s: Snapshot): string {
  const model = createWorkspaceModel();
  model.live.value = view(s, true, [{ axis: 'x', machine: 0, work: 0 }]);
  model.actions.value = { motion: async () => null } as unknown as LiveActions;
  return renderToString(h(PositionPanel, { model }));
}

beforeEach(() => { jobStep.value = 'zero'; open(TWO); });
afterEach(() => { jobStep.value = 'file'; currentFile.value = null; });

describe('a file with two zeros (WK-1)', () => {
  it('the card names both', () => {
    expect(card(zeroAsk(board(1), null))).toContain('The file cuts in G54 and G55. Each has its own zero.');
    expect(systemsText(['G54'])).toBeNull();
    expect(systemsText(['board', 'G55', 'G56'])).toBe("The file cuts in the board's system, G55 and G56. Each has its own zero.");
  });

  it('offers the second one only after the first is zeroed, and no longer once both are', () => {
    expect(systemOffered(board(1))).toBeNull();
    expect(systemOffered(board(1, { 1: HERE }))).toBe('G55');
    expect(systemOffered(board(2, { 1: HERE }))).toBeNull();
    expect(systemOffered(board(2, { 1: HERE, 2: HERE }))).toBeNull();
    jobStep.value = 'run';
    expect(systemOffered(board(1, { 1: HERE }))).toBeNull();
  });

  it('is an offer: Next only loses its blue, the zero buttons and Probe Z stay', () => {
    const s = board(1, { 1: HERE });
    expect(zeroComesNext(s, null)).toBe(true);
    const html = position(s);
    expect(html).toMatch(/data-action="zero-select"[^>]*>Select G55 first</);
    expect(html).toContain('Probe Z');
    const zeros = html.match(/<button[^>]*aria-label="Set [^"]*work zero[^>]*>/g) ?? [];
    expect(zeros.length).toBeGreaterThan(0);
    expect(zeros.filter((b) => /\sdisabled(=|\s|>)/.test(b))).toEqual([]);
  });

  it('is not made when the file leaves its first system to the board: that part would be cut in G55 too', () => {
    open(TWO.replace(' G54', ''));
    expect(currentFile.value?.preview?.cutSystems?.systems).toEqual(['board', 'G55']);
    expect(systemOffered(board(1, { 1: HERE }))).toBeNull();
  });
});

describe('a file with two zeros whose first part names no system (RW-2)', () => {
  const HELP = 'Write G54 at the start of the file, then open it again to set each zero.';
  beforeEach(() => { open(TWO.replace(' G54', '')); });

  it('asks for the zero of the board’s system first', () => {
    const html = card(zeroAsk(board(1), null));
    expect(html).toContain('Jog the tool');
    expect(html).not.toContain(HELP);
  });

  it('once that is set, says what helps instead of "set", and Next is not blue', () => {
    const s = board(1, { 1: HERE });
    const html = card(zeroAsk(s, null));
    expect(html).toContain(HELP);
    expect(html).not.toContain('Jog the tool');
    expect(html).not.toContain('Zero set on the board');
    expect(html).toContain('title="The first part names no system, so it cuts in the one the board is in."');
    expect(zeroComesNext(s, null)).toBe(true);
  });

  it.each([
    ['two parts', 'G21 G90\nG1 X5 F600\nG55\nG1 X9\nM30\n'],
    ['a name line and a comment first', '%\nO1000\n(part)\nG21 G90\nG1 X5 F600\nG55\nG1 X9\nM30\n%\n'],
    ['an arc first, and three zeros','G21 G90\nG2 X5 Y5 I5 F600\nG55 G1 X9\nG56\nG1 X1\nM30\n'],
    ['a G92 of its own', 'G21 G90\nG92 X0 Y0 Z0\nG1 X5 F600\nG55\nG1 X9\nM30\n'],
    ['a tool change in the first part', 'G21 G90\nG1 X5 F600\nT2 M6\nG1 X1\nG55\nG1 X9\nM30\n'],
  ])('what it says to write helps: with G54 in the first line every part has a name (%s)', (_label, text) => {
    const s = board(1, { 1: HERE });
    open(text);
    expect(zeroAsk(s, null).unnamed).toBe('G54');
    const systems = open(`G54\n${text}`).cutSystems?.systems;
    expect(systems?.[0]).toBe('G54');
    expect(systems).not.toContain('board');
    expect(zeroAsk(s, null).unnamed).toBeNull();
    expect(systemOffered(s)).toBe('G55');
  });

  it('names the system the board is in', () => {
    expect(zeroAsk(board(3, { 3: HERE }), null).unnamed).toBe('G56');
  });

  it('is silent once every zero is set, and for a file that names them all', () => {
    const both = board(1, { 1: HERE, 2: HERE });
    expect(zeroAsk(both, null).unnamed).toBeNull();
    expect(zeroComesNext(both, null)).toBe(false);
    open(TWO);
    expect(zeroAsk(board(1, { 1: HERE }), null).unnamed).toBeNull();
  });
});

describe('what comes before the press', () => {
  it('the system of the file (WK-5)', () => {
    open(ONE);
    expect(card(zeroAsk(board(1), null))).toMatch(/Select G55 first\..*Jog the tool/);
    expect(card(zeroAsk(board(2), null))).not.toContain('Select G55');
  });

  it('the card keeps room for it as long as the file names a system, whatever is selected or set', () => {
    const roomy = (s: Snapshot) => card(zeroAsk(s, null)).includes('class="zero-panel names-system"');
    open(ONE);
    expect([board(1), board(2), board(2, { 2: HERE })].map(roomy)).toEqual([true, true, true]);
    open(ONE.replace(' G55', ''));
    expect(roomy(board(1))).toBe(false);
  });

  it('the position, in Position (WK-7)', () => {
    const html = card({ ...PRESS_HERE, press: 'check' });
    expect(html).toContain('Press Check… in Position first.');
    expect(html).not.toContain('Jog the tool');
    expect(zeroAsk(board(1), { kind: 'unknown', title: '', lines: [], actions: [] }).press).toBe('check');
  });

  it('nothing in a tab that does not have the machine (WK-11)', () => {
    expect(card({ ...PRESS_HERE, press: 'elsewhere' })).not.toContain('Jog the tool');
    expect(zeroAsk(null, { kind: 'observer', title: '', lines: [], actions: [] }).press).toBe('elsewhere');
  });
});

it('the system of a line is the last one named up to it, comments left out', () => {
  const file = open(TWO);
  expect([1, 3, 4, 6, 99].map((line) => systemAtLine(file, line))).toEqual(['G54', 'G54', 'G55', 'G55', 'G55']);
  expect(systemAtLine(open('G21 G90\nG59.1\nG1 X1 F100\n'), 3)).toBeNull();
});
