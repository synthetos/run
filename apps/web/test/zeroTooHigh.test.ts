/** Z zero set with the tool still at the top: Check and Run say what to do, with the way to Zero (walk of 2026-12-31). */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { activeJobStore, plannedZero, SEED_JOB, type Job } from '../src/workspace/jobModel.ts';
import { jobStep } from '../src/workspace/jobWorkflow.ts';
import type { JobSnapshot } from '../src/workspace/jobUi.ts';
import { readyModel, type ReadyInput } from '../src/workspace/run/readyModel.ts';
import { blockedNote } from '../src/workspace/run/RunWarnings.ts';
import { zeroTooHighFor } from '../src/workspace/run/zeroTooHigh.ts';
import { PlacePanel } from '../src/workspace/views/PlacePanel.ts';
import { CheckCard } from '../src/workspace/views/check/CheckCard.tsx';
import { stepValues } from '../src/workspace/views/run/stepValues.ts';
import { job, liveModel, snap, zeroReads } from './jobFixtures.ts';
import { all, byAttr, one, root, text, type El } from './tree.ts';

const WORDS = 'Z zero is too high. Lower the tool to the stock and set Z again.';
const LIMIT = 'Z would reach machine 65 mm, beyond its travel limit of 60 mm';
const bytes = new TextEncoder().encode('G21 G90 G17\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F200\nG1 X40 F900\nG0 Z5\nM30\n');
const result = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result;

function blocked(lowerZero: boolean): JobSnapshot {
  const block = { kind: 'outside' as const, line: 2, text: `line 2: ${LIMIT}`, ...(lowerZero ? { lowerZero: true as const } : {}) };
  const base = job();
  return { ...base, hash: result.hash, phase: 'blocked', report: { ...base.report!, blocked: true, counts: { block: 1, warn: 0, change: 0, info: 0 },
    blocks: [{ rule: block.kind, line: 2, message: LIMIT }], travel: { block, confirm: null } } };
}

function check(state: JobSnapshot): El {
  let el: El | undefined;
  renderToString(h(() => { el = root(h(CheckCard, { result, job: state, travel: null, onView: () => {} })); return null; }, null));
  return el!;
}

let before: Job | null;
beforeEach(() => {
  before = activeJobStore.value.peek();
  activeJobStore.value.value = SEED_JOB;
  currentFile.value = { name: 'part.nc', bytes, preview: result };
});
afterEach(() => { activeJobStore.value.value = before; currentFile.value = null; jobStep.value = 'file'; });

it('Check says what to do, with one button to Zero', () => {
  const card = check(blocked(true));
  const row = one(card, byAttr('data-check', 'verdict'));
  expect(text(one(row, byAttr('class', 'check-label')))).toBe(WORDS);
  expect(all(row, byAttr('data-action', 'check-zero'))).toHaveLength(1);
  expect(text(card)).not.toContain('travel limit');
  const [button, ...rest] = all(card, el => el.tag === 'button' && text(el) === 'Go to Zero');
  expect(rest).toEqual([]);
  (button!.props['onClick'] as () => void)();
  expect(jobStep.value).toBe('zero');
});

it('the step bar asks for a look at Zero, not a tick, until Z is set again', () => {
  const zero = (lowerZero: boolean) => {
    const plan = plannedZero(SEED_JOB);
    const { model } = liveModel(snap({ missingSwitchAxes: [], job: blocked(lowerZero), values: zeroReads(plan) }));
    return stepValues({ state: { status: 'ready', fileName: 'part.nc', result } } as never, model, 'check').steps[2]?.state;
  };
  expect(zero(true)).toBe('needs');
  expect(zero(false)).toBe('done');
});

it('the Zero card says it in place of its usual sentence, until Z is set again', () => {
  const card = (lowerZero: boolean) => {
    const { model } = liveModel(snap({ missingSwitchAxes: [], job: blocked(lowerZero) }));
    const tooHigh = zeroTooHighFor(model.live.value!.message!.snapshot.job, result);
    let el: El | undefined;
    renderToString(h(() => { el = root(h(PlacePanel, { job: SEED_JOB, edit: () => {}, advanced: false, travel: null, tooHigh })); return null; }, null));
    return one(el!, byAttr('class', 'zero-act'));
  };
  expect(text(card(true))).toBe(WORDS);
  expect(text(card(false))).toContain('Jog the tool to the blue point');
  expect(zeroTooHighFor(blocked(true), { hash: 'another file' })).toBe(false);
});

it('Check keeps the limit text where a lower zero would not cure it', () => {
  const card = check(blocked(false));
  expect(text(one(card, byAttr('data-check', 'verdict')))).toBe(LIMIT);
  expect(text(card)).not.toContain('Z zero is too high');
});

const READY: ReadyInput = {
  connected: true, jobsOn: true, block: null, wait: null, fileName: 'part.nc', check: { state: 'blocked', line: 2, message: LIMIT, more: 0 },
  zero: { state: 'match', comparable: true }, homed: true, homedBy: 'homing', canHome: true, travel: { kind: 'fits' }, modes: null, feeds: 'Feeds: within range', spindle: null,
};

it('Run says the same with a button to Zero, and Start stays off', () => {
  const at = (lowerZero: boolean) => {
    const model = readyModel({ ...READY, check: { state: 'blocked', line: 2, message: LIMIT, more: 0, lowerZero } });
    return { blocked: model.blocked, file: model.items.find(i => i.id === 'file')! };
  };
  expect(at(true)).toMatchObject({ blocked: true, file: { mark: 'blocked', summary: WORDS, actions: [{ id: 'place', label: 'Go to Zero' }] } });
  expect(at(false)).toMatchObject({ blocked: true, file: { mark: 'blocked', summary: `Line 2: ${LIMIT}`, actions: [] } });
});

it('the note has the limit under its details', () => {
  expect(blockedNote(blocked(true).report!)).toMatchObject({ title: 'Z zero is too high.', body: 'Lower the tool to the stock and set Z again.', detail: LIMIT, link: { kind: 'step', step: 'zero' } });
  expect(blockedNote(blocked(false).report!)).toMatchObject({ title: 'File needs changes.', detail: LIMIT });
});
