/**
 * Zero depth and the Bed top fields read the whole text or nothing. A browser number field drops what it does not
 * know: a pasted "−5" (the long minus Run itself shows) became 5, which moves the job's Z zero the wrong way.
 */
import { h, type ComponentChild } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BedTopField, DrawingNumber } from '../src/projects/BedTopField.tsx';
import { ContextHelp } from '../src/shell/ContextHelp.tsx';
import { activeJob, placementOffset, SEED_JOB, setActiveJob, withOffset, type Job } from '../src/workspace/jobModel.ts';
import { bedOf, machineStore, type MachineProfile } from '../src/workspace/library.ts';
import { BedGridForm } from '../src/workspace/views/BedGridForm.tsx';
import { BedSection } from '../src/workspace/views/BedSection.tsx';
import { readNumber, stepNumber } from '../src/workspace/views/fields/readNumber.ts';
import { ZeroDepth } from '../src/workspace/views/PlaceOffset.tsx';
import { JobBedEditor } from '../src/workspace/views/SetupView.tsx';
import { machine } from './syncFixtures.ts';
import { all, one, rootUntil, text, type El } from './tree.ts';

interface Field { readonly input: () => El; readonly stored: () => number }

function drawn(node: () => ComponentChild): El {
  let el: El | undefined;
  renderToString(h(() => { el = rootUntil(node(), [ContextHelp, BedGridForm]); return null; }, null));
  return el!;
}

/** The input whose label says `name`. */
function labelled(panel: El, name: string): El {
  const label = [panel, ...all(panel, (el) => el.tag === 'label')].find((el) => el.tag === 'label' && text(el).startsWith(name));
  return one(label!, (el) => el.tag === 'input');
}

function zeroDepth(height: 'top' | 'bottom'): Field {
  let job: Job = withOffset({ ...SEED_JOB, placement: { ...SEED_JOB.placement, datum: { ...SEED_JOB.placement.datum, height } } }, { x: 1, y: 2, z: 7 });
  const edit = (change: (j: Job) => Job): void => { job = change(job); };
  return { input: () => labelled(drawn(() => h(ZeroDepth, { job, edit })), ''), stored: () => placementOffset(job).z };
}

function machineBed(): Field {
  const current = (): MachineProfile => machineStore.value.peek()[0]!;
  return { input: () => labelled(drawn(() => h(BedSection, { machine: current() })), 'Bed top'), stored: () => bedOf(current()).toMachine.z };
}

const jobBed = (): Field => ({ input: () => labelled(drawn(() => h(JobBedEditor, null)), 'Bed top'), stored: () => activeJob.peek()!.setup.bed.toMachine.z });

function drawingBed(): Field {
  let value = 7;
  return { input: () => labelled(drawn(() => h(BedTopField, { value, save: (z: number) => { value = z; } })), 'Bed top'), stored: () => value };
}

function drawingSize(min: number): Field {
  let value = 7;
  return { input: () => labelled(drawn(() => h(DrawingNumber, { label: 'Scale', unit: '×', name: 'scale', value, step: min, min, save: (n: number) => { value = n; } })), 'Scale'), stored: () => value };
}

const FIELDS:readonly (readonly [string, () => Field])[] = [
  ['Zero depth, below top', () => zeroDepth('top')],
  ['Zero depth, above bottom', () => zeroDepth('bottom')],
  ['Bed top in Machines', machineBed],
  ['Bed top of the job’s bed', jobBed],
  ['Bed top in the drawing import', drawingBed],
];

/** Puts `typed` in the field and leaves it, as a browser field of its type would hand it over. Returns what it shows then. */
function enter(field: Field, typed: string): string {
  const el = field.input();
  const dropped = typed.replace(/[^0-9.eE+-]/g, '');
  const input = { value: el.props['type'] === 'number' ? (Number.isNaN(Number(dropped)) ? '' : dropped) : typed };
  (el.props['onChange'] as (event: unknown) => void)({ currentTarget: input });
  return input.value;
}

beforeEach(() => {
  machineStore.set([machine]);
  setActiveJob(SEED_JOB);
});

describe.each(FIELDS)('%s', (_name, make) => {
  it.each([['−5', -5], ['-5', -5], ['−2.5', -2.5], ['-0.5', -0.5], [' 12 ', 12], ['0', 0]])('takes "%s" as it is written', (typed, value) => {
    const field = make();
    enter(field, '7');
    expect(enter(field, typed)).toBe(String(value));
    expect(field.stored()).toBe(value);
  });

  it.each(['2,5', '-2,5', '1,000', '5 mm', '−', '-', '', '--5', '5-', '1e3', '1 000', 'abc', 'Infinity'])('"%s" is not a number: the stored one comes back', (typed) => {
    const field = make();
    enter(field, '7');
    expect(enter(field, typed)).toBe('7');
    expect(field.stored()).toBe(7);
  });
});

/** One input on the page. It keeps its text while the panel redraws, and every event goes to the newest handlers. */
function keyboard(field: Field) {
  const input = { value: String(field.input().props['defaultValue']) };
  const fire = (name: string, more: object = {}): void => { (field.input().props[name] as ((e: unknown) => void) | undefined)?.({ currentTarget: input, preventDefault: vi.fn(), ...more }); };
  return { input, fire, key: (key: string, held: object = {}) => { fire('onKeyDown', { key, ...held }); } };
}

describe('the arrow keys', () => {
  it('step from the text in the field, and stop at a limit', () => {
    const field = zeroDepth('top');
    const { input, key, fire } = keyboard(field);
    input.value = '−0.1';
    key('ArrowUp');
    key('ArrowUp');
    fire('onBlur');
    expect([input.value, field.stored()]).toEqual(['0.1', 0.1]);
    input.value = '10000';
    key('ArrowUp');
    expect([input.value, field.stored()]).toEqual(['10000', 0.1]);
  });

  it.each([['leaving the field', 'onBlur', {}], ['Enter', 'onKeyDown', { key: 'Enter' }]])('held down in Machines save one bed revision, on %s', (_how, name, event) => {
    const field = machineBed();
    const revision = () => bedOf(machineStore.value.peek()[0]!).revision;
    const before = revision();
    const { input, key, fire } = keyboard(field);
    for (let i = 0; i < 20; i++) key('ArrowUp', { repeat: i > 0 });
    expect([input.value, revision()]).toEqual(['-48', before]);
    fire(name, event);
    fire('onBlur');
    expect([field.stored(), revision()]).toEqual([-48, before + 1]);
  });

  it('after typing save one revision on Enter, though the browser reports the typing as well', () => {
    const field = machineBed();
    const { input, key, fire } = keyboard(field);
    input.value = '4';
    key('ArrowUp');
    key('Enter');
    fire('onChange');
    fire('onBlur');
    expect([field.stored(), bedOf(machineStore.value.peek()[0]!).revision]).toEqual([4.1, 1]);
  });

  it('save nothing when they end where they began, and typing after them is saved once', () => {
    const field = machineBed();
    const revision = () => bedOf(machineStore.value.peek()[0]!).revision;
    const before = revision();
    const { input, key, fire } = keyboard(field);
    key('ArrowUp');
    key('ArrowDown');
    fire('onBlur');
    expect(revision()).toBe(before);
    key('ArrowUp');
    input.value = '5';
    fire('onChange');
    fire('onBlur');
    expect([field.stored(), revision()]).toEqual([5, before + 1]);
  });

  it.each(['shiftKey', 'metaKey', 'ctrlKey', 'altKey'])('keep their text meaning with %s', (held) => {
    const { input, fire } = keyboard(zeroDepth('top'));
    const preventDefault = vi.fn();
    fire('onKeyDown', { key: 'ArrowUp', [held]: true, preventDefault });
    expect([input.value, preventDefault.mock.calls.length]).toEqual(['7', 0]);
  });
});

it('asks a phone for a keyboard with a minus only where a negative number is allowed', () => {
  const keypads = [zeroDepth('top'), machineBed(), jobBed(), drawingBed(), drawingSize(0.1)].map((field) => field.input().props['inputmode']);
  expect(keypads).toEqual(['text', 'text', 'text', 'text', 'decimal']);
});

it.each(['2,5', '−5', '0', ''])('Scale and Height of a drawing refuse "%s"', (typed) => {
  const field = drawingSize(0.1);
  expect(enter(field, typed)).toBe('7');
  expect(field.stored()).toBe(7);
  expect([enter(field, '2.5'), field.stored()]).toEqual(['2.5', 2.5]);
});

it('reads a number only from the whole text, and steps without a floating-point tail', () => {
  expect([readNumber('+3.'), readNumber('.5'), readNumber('−.5'), readNumber('-0'), readNumber('5−'), readNumber('9'.repeat(400))]).toEqual([3, 0.5, -0.5, 0, null, null]);
  expect([stepNumber(0.1, 0.05, 1), stepNumber(0, 0.1, -1), stepNumber(-1, 1, 1)]).toEqual([0.15, -0.1, 0]);
});
