/**
 * Every typed number in Run is read whole or not at all (fields/readNumber.ts). A browser number field drops what it
 * does not know, so "2,5" as a motor's step angle became 25 and waited to be written to the board.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { h, type ComponentChild } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyDiagram, type WiringBoard } from '@synthetos/wiring';
import { BOARD_DEFINITIONS } from '@synthetos/schema';
import { ContextHelp } from '../src/shell/ContextHelp.tsx';
import { createReducer, initialState } from '../src/wiring/editorState.ts';
import { DEFAULT_FORM, WiringEditorView } from '../src/wiring/WiringEditor.tsx';
import { draftFromTemplate, type MachineDraft } from '../src/wizard/machineDraft.ts';
import { Machine } from '../src/wizard/steps/Machine.tsx';
import { clearDraft, draftStore, setDraft } from '../src/workspace/boardFacts.ts';
import { machineStore, selectedMachineStore } from '../src/workspace/library.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { CATALOGUE } from '../src/workspace/machineDrawings.ts';
import { SettingControl } from '../src/workspace/settings/SettingControl.tsx';
import { saveToolDraft } from '../src/workspace/tools/saveTool.ts';
import { parseLength } from '../src/workspace/tools/units.ts';
import { BedGridForm } from '../src/workspace/views/BedGridForm.tsx';
import { fieldsFromForm, materialFormOf } from '../src/workspace/views/materialFormState.ts';
import { TinygMapping } from '../src/workspace/views/TinygMapping.tsx';
import { ToolShapeFields } from '../src/workspace/views/ToolShapeFields.ts';
import { ToolNumberInput } from '../src/workspace/views/tools/ToolNumberInput.ts';
import type { Hooks } from '../src/workspace/views/run/motionHooks.tsx';
import { speedField } from '../src/workspace/views/run/speedField.ts';
import { boardView } from './boardViews.ts';
import { machine } from './syncFixtures.ts';
import { byAttr, one, root, rootUntil, text, type El } from './tree.ts';

const NOT_NUMBERS = ['2,5', '1,000', '5 mm', '−', '--5', '1e3', '1 000', 'abc'];

function drawn(node: () => ComponentChild): El {
  let el: El | undefined;
  renderToString(h(() => { el = rootUntil(node(), [ContextHelp]); return null; }, null));
  return el!;
}

/** Types in the field and leaves it, as a browser field of its type would hand it over. Returns what it shows then. */
function enter(el: El, typed: string): string {
  const dropped = typed.replace(/[^0-9.eE+-]/g, '');
  const input = { value: el.props['type'] === 'number' ? (Number.isNaN(Number(dropped)) ? '' : dropped) : typed };
  (el.props['onInput'] as ((e: unknown) => void) | undefined)?.({ currentTarget: input });
  (el.props['onChange'] as ((e: unknown) => void) | undefined)?.({ currentTarget: input });
  return input.value;
}

const labelled = (panel: El, name: string): El =>
  one(one(panel, (el) => el.tag === 'label' && text(el).startsWith(name)), (el) => el.tag === 'input');

const saved = { machines: machineStore.value.peek(), selected: selectedMachineStore.value.peek() };
beforeEach(() => {
  clearDraft();
  machineStore.set([machine]);
  selectedMachineStore.set(machine.id);
});
afterEach(() => {
  machineStore.set(saved.machines);
  selectedMachineStore.set(saved.selected);
});

describe('a board setting', () => {
  const view = boardView({ settings: { xfr: 800 } });
  const field = (): El => one(root(h(SettingControl, { k: 'xfr', view })), (e) => e.tag === 'input');

  it.each(NOT_NUMBERS)('"%s" never becomes a pending change: the board value comes back', (typed) => {
    expect(enter(field(), typed)).toBe('800');
    expect(draftStore.value.value).toEqual({});
  });

  it('keeps the pending change it had when the new text is no number, and drops it when the field is cleared', () => {
    setDraft('xfr', 1234);
    expect(enter(field(), '2,5')).toBe('1234');
    expect(draftStore.value.value).toEqual({ xfr: 1234 });
    expect(enter(field(), '')).toBe('800');
    expect(draftStore.value.value).toEqual({});
  });

  it('takes a number as it is written, and arrow keys make one pending change on leaving', () => {
    enter(field(), ' 2.5 ');
    expect(draftStore.value.value).toEqual({ xfr: 2.5 });
    const input = { value: '2.5' };
    const fire = (name: string, more: object = {}): void => { (field().props[name] as (e: unknown) => void)({ currentTarget: input, preventDefault: vi.fn(), ...more }); };
    fire('onKeyDown', { key: 'ArrowUp' });
    expect([input.value, draftStore.value.value]).toEqual(['3.5', { xfr: 2.5 }]);
    fire('onBlur');
    expect(draftStore.value.value).toEqual({ xfr: 3.5 });
  });

  it('asks a phone for the decimal keys: this setting cannot be negative', () => {
    expect(field().props['inputmode']).toBe('decimal');
  });
});

describe('the machine profile beside the board', () => {
  const field = (name: string): El => one(drawn(() => h(TinygMapping, { model: null })), byAttr('aria-label', `${name}, your profile`));
  const angle = (): number | undefined => machineStore.value.peek()[0]!.axes?.x?.stepAngle;

  it('step angle: no number gives the stored one back, an empty field clears it', () => {
    enter(field('Step angle'), '1.8');
    for (const typed of [...NOT_NUMBERS, '-1']) expect(enter(field('Step angle'), typed)).toBe('1.8');
    expect(angle()).toBe(1.8);
    expect(enter(field('Step angle'), '')).toBe('');
    expect(angle()).toBeUndefined();
  });

  it('travel cannot be cleared', () => {
    const was = machineStore.value.peek()[0]!.travel.x;
    for (const typed of ['', '2,5']) expect(enter(field('Travel'), typed)).toBe(String(was));
    expect(machineStore.value.peek()[0]!.travel.x).toBe(was);
  });
});

describe('a tool', () => {
  it('the number: text that is no number is never the last number again, so Save refuses it', () => {
    const onNumber = vi.fn();
    const field = drawn(() => h(ToolNumberInput, { number: 7, onNumber }));
    enter(field, '2,5');
    expect(onNumber.mock.calls).toEqual([[NaN]]);
    const entry = SEED_TOOLS[0]!;
    expect(saveToolDraft(entry, entry.tool, NaN)).toBe('A T number is a whole number from 1 up.');
    onNumber.mockClear();
    enter(field, '12');
    expect(onNumber.mock.calls).toEqual([[12]]);
  });

  it('a shape size is not changed by text that is no number', () => {
    const tool = SEED_TOOLS[0]!.tool;
    const set = vi.fn();
    const field = one(drawn(() => h('div', null, h(ToolShapeFields, { tool, set }))), byAttr('data-tool-field', 'shank'));
    for (const typed of [...NOT_NUMBERS, '0', '']) expect(enter(field, typed)).toBe(String(tool.geometry.shank));
    expect(set).not.toHaveBeenCalled();
  });

  it('lengths are read by the same reader, fractions of an inch beside it', () => {
    expect([parseLength('3.175', 'mm'), parseLength('1/2', 'in'), parseLength('2,5', 'mm'), parseLength('−5', 'mm')]).toEqual([3.175, 12.7, null, null]);
  });
});

describe('jog and spindle speed', () => {
  function speed(arrowStep?: number) {
    const slots: unknown[] = [];
    return () => {
      let i = 0;
      const state = (initial: unknown) => {
        const slot = i++;
        if (!(slot in slots)) slots[slot] = initial;
        return [slots[slot], (v: unknown) => { slots[slot] = v; }];
      };
      return speedField({ state, memo: (make: () => unknown) => make() } as unknown as Hooks, { min: 10, max: 5000, default: 600, ...(arrowStep === undefined ? {} : { arrowStep }) }, 'Must be 10 to 5000.', 'err');
    };
  }

  it.each(['2,500', '1,5', '5001', ''])('"%s" stays in the field with the error, and no speed is offered', (typed) => {
    const field = speed();
    const input = root(h('input', field().input(true)));
    enter(input, typed);
    (input.props['onBlur'] as () => void)();
    expect(field().input(true)).toMatchObject({ type: 'text', value: typed, 'aria-invalid': true });
    expect(field()).toMatchObject({ valid: false, reason: 'Must be 10 to 5000.' });
    expect(field().error).not.toBeNull();
  });

  it.each([[undefined, '601'], [10, '610']])('an arrow key steps by %s', (step, shown) => {
    const field = speed(step);
    const input = root(h('input', field().input(true)));
    (input.props['onKeyDown'] as (e: unknown) => void)({ key: 'ArrowUp', preventDefault: vi.fn() });
    expect(field()).toMatchObject({ value: Number(shown), valid: true });
  });
});

describe('the bed', () => {
  it('a hole grid size gives the stored number back', () => {
    const field = labelled(drawn(() => h(BedGridForm, { machine: { ...machine, templateId: 'xcarve' } })), 'Pitch X');
    for (const typed of [...NOT_NUMBERS, '0', '']) expect(enter(field, typed)).toBe('75');
  });

  it('the wizard keeps its bed size', () => {
    const draft = draftFromTemplate(CATALOGUE[0]!);
    const drafts: MachineDraft[] = [];
    const field = labelled(drawn(() => h(Machine, { model: null, draft, owner: null, onUseOwner: () => {}, onDraft: (d) => { drafts.push(d); } })), 'Bed width');
    for (const typed of [...NOT_NUMBERS, '']) expect(enter(field, typed)).toBe(String(draft.width));
    expect(drafts).toEqual([]);
    enter(field, '412.5');
    expect(drafts.at(-1)).toMatchObject({ width: 412.5, edited: { width: true } });
  });
});

it('a part of the wiring diagram keeps its number', () => {
  const board = BOARD_DEFINITIONS.find((b) => b.id === 'tinyg-v8@8') as WiringBoard;
  const state = createReducer(board)(initialState(emptyDiagram(board.id)), { type: 'addPart', kind: 'psu', label: 'PSU' });
  const dispatch = vi.fn();
  const view = root(h(WiringEditorView, { board, dialect: 'tinyg-en', state, dispatch, form: DEFAULT_FORM, setForm: () => undefined, attested: false, setAttested: () => undefined } as never));
  const field = one(view, (e) => e.tag === 'input' && String(e.props['id']).endsWith('-volts'));
  const was = String(state.diagram.parts[0]!.props['volts']);
  for (const typed of [...NOT_NUMBERS, '']) expect(enter(field, typed)).toBe(was);
  expect(dispatch).not.toHaveBeenCalled();
  enter(field, '36.5');
  expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'setProp', name: 'volts', value: 36.5 }));
});

it('a material does not take the front of a text for the number', () => {
  const form = { ...materialFormOf(null), name: 'Walnut', density: '2,5' };
  const fields = fieldsFromForm(form, null);
  expect(typeof fields === 'string' ? fields : fields.physical.density).toBeUndefined();
});

it('no field in the sources is a browser number field any more, and none reads its text itself', () => {
  const src = join(import.meta.dirname, '../src');
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file));
  expect(files.length).toBeGreaterThan(100);
  const own = files.filter((file) => /type(?:: ?'|=")number['"]|type=number\]|parseFloat\(\(?(?:e\.|raw|s\b|input|price)/.test(readFileSync(join(src, file), 'utf8')));
  expect(own).toEqual([]);
});
