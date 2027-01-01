import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, expect, it, vi } from 'vitest';
import { gridHoles, XCARVE_HOLE_GRID } from '../src/workspace/bedHoleGrid.ts';
import { outsideBedHoleNote } from '../src/workspace/bedHoles.ts';
import { ToolBuyTab, ToolCuttingTab } from '../src/workspace/views/tools/ToolRecordsTabs.tsx';
import { ToolDetailsTab } from '../src/workspace/views/tools/ToolDetailsTab.tsx';
import { ToolModal } from '../src/workspace/views/tools/ToolModal.ts';
import { ToolShapeTab } from '../src/workspace/views/tools/ToolShapeTab.tsx';
import { AccountProject } from '../src/projects/AccountProject.tsx';
import { DownloadProject } from '../src/projects/ProjectZipActions.tsx';
import { ContextHelp } from '../src/shell/ContextHelp.tsx';
import { projectDownload } from '../src/workspace/cloud/projectSyncState.ts';
import { uiLevel } from '../src/workspace/jobWorkflow.ts';
import { createWorkspaceModel } from '../src/workspace/model.ts';
import { MyMachine, MachineArt } from '../src/workspace/views/MyMachine.tsx';
import { MachineAxesField } from '../src/workspace/views/MachineAxesField.tsx';
import { MachineCoolantField } from '../src/workspace/views/MachineCoolantField.tsx';
import { bedOf, machineStore, selectedMachineStore, toolStore } from '../src/workspace/library.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { BedGridForm } from '../src/workspace/views/BedGridForm.tsx';
import { BedSection } from '../src/workspace/views/BedSection.tsx';
import { AddLink, PurchaseLine } from '../src/workspace/views/PurchaseLinks.tsx';
import { ToolNumberField } from '../src/workspace/views/ToolNumberField.tsx';
import { ToolNumberInput } from '../src/workspace/views/tools/ToolNumberInput.ts';
import { machine, project } from './syncFixtures.ts';
import { all, byAttr, one, root, rootUntil, text, type El } from './tree.ts';

// Replay one component per test, retaining its local fields between input events.
const state = vi.hoisted(() => ({ index: 0, fields: [] as unknown[] }));
vi.mock('preact/hooks', async importOriginal => ({
  ...await importOriginal<typeof import('preact/hooks')>(),
  useState(initial: unknown) {
    const slot = state.index++;
    const from = (value: unknown, was: unknown): unknown => (typeof value === 'function' ? (value as (v: unknown) => unknown)(was) : value);
    if (!(slot in state.fields)) state.fields[slot] = from(initial, undefined);
    return [state.fields[slot], (value: unknown) => { state.fields[slot] = from(value, state.fields[slot]); }];
  },
  useRef(initial: unknown) {
    const slot = state.index++;
    return state.fields[slot] ??= { current: initial };
  },
}));

const previous = { machines: machineStore.value.peek(), tools: toolStore.value.peek(), level: uiLevel.value.peek() };
afterEach(() => {
  vi.restoreAllMocks();
  state.fields = [];
  machineStore.set(previous.machines);
  toolStore.set(previous.tools);
  uiLevel.set(previous.level);
});

function replay(render: () => El) {
  return () => { state.index = 0; return render(); };
}
function fire(el: El, event: string, value = '') {
  const handler = el.props[event] as (e: object) => void;
  handler({ preventDefault: vi.fn(), currentTarget: { value } });
}
/** Types and leaves as a browser does: no change event when the text ends as it was on entering the field. */
function type(el: () => El, value: string) {
  const input = { value };
  const send = (event: string) => (el().props[event] as (e: object) => void)({ currentTarget: input });
  send('onInput');
  if (value !== String(el().props['defaultValue'])) send('onChange');
  send('onBlur');
}

it('shows purchase metadata, the destination and a named remove action', () => {
  const onRemove = vi.fn();
  const line = root(PurchaseLine({ p: { kind: 'link', vendor: '', url: 'https://www.example.com/tool',
    price: 5, sku: 'ABC', boughtAt: '2026-12-10' }, onRemove }));
  const link = one(line, e => e.tag === 'a');
  expect(link.props).toMatchObject({ href: 'https://www.example.com/tool', target: '_blank', rel: 'noopener noreferrer nofollow' });
  expect(text(link)).toBe('example.com (opens in a new tab)');
  expect(text(one(line, e => e.tag === 'small'))).toBe('ABC · $5.00 · bought 2026-12-10');
  fire(one(line, byAttr('aria-label', 'Remove the link to example.com')), 'onClick');
  expect(onRemove).toHaveBeenCalledOnce();
});

it('leaves a non-web purchase address as plain text', () => {
  const line = root(PurchaseLine({ p: { kind: 'link', vendor: '', url: 'file:///catalog' } }));
  expect(text(line)).toBe('file:///catalog');
  expect(all(line, e => e.tag === 'a' || e.tag === 'button')).toHaveLength(0);
});

it('keeps refused purchase details for correction and clears them on save', () => {
  const onAdd = vi.fn().mockReturnValueOnce('Already in this list').mockReturnValue(null);
  const form = replay(() => root(AddLink({ onAdd })));
  const field = (label: string) => one(form(), byAttr('aria-label', label));
  fire(field('Link'), 'onInput', 'invalid');
  fire(form(), 'onSubmit');
  expect(text(one(form(), byAttr('role', 'alert')))).toContain('full web address');
  expect(onAdd).not.toHaveBeenCalled();
  fire(one(form(), byAttr('data-action', 'more-link')), 'onClick');
  fire(field('Shop'), 'onInput', '  Parts  ');
  fire(field('Price in US dollars'), 'onInput', '12.50');
  fire(field('Link'), 'onInput', 'https://example.com/one');
  fire(form(), 'onSubmit');
  expect(text(one(form(), byAttr('role', 'alert')))).toBe('Already in this list');
  expect(field('Link').props['value']).toBe('https://example.com/one');
  fire(field('Link'), 'onInput', 'https://example.com/two');
  fire(form(), 'onSubmit');
  expect(onAdd).toHaveBeenLastCalledWith({ kind: 'link', url: 'https://example.com/two', vendor: 'Parts', price: 12.5, currency: 'USD' });
  for (const label of ['Link', 'Shop', 'Price in US dollars']) expect(field(label).props['value']).toBe('');
  expect(all(form(), byAttr('role', 'alert'))).toHaveLength(0);
});

it.each(['2,5', '−5', '5 USD'])('a price of "%s" is cleared on leaving and never added as another price', typed => {
  const onAdd = vi.fn().mockReturnValue(null);
  const form = replay(() => root(AddLink({ onAdd })));
  const field = (label: string) => one(form(), byAttr('aria-label', label));
  fire(one(form(), byAttr('data-action', 'more-link')), 'onClick');
  fire(field('Link'), 'onInput', 'https://example.com/one');
  fire(field('Price in US dollars'), 'onInput', typed);
  fire(form(), 'onSubmit');
  expect(onAdd).toHaveBeenLastCalledWith({ kind: 'link', url: 'https://example.com/one', vendor: 'example.com' });
  fire(field('Price in US dollars'), 'onInput', typed);
  fire(field('Price in US dollars'), 'onChange', typed);
  expect(field('Price in US dollars').props['value']).toBe('');
});

it('restores the saved T number after a clash and clears the warning on a free number', () => {
  toolStore.set(SEED_TOOLS);
  const render = replay(() => root(ToolNumberField({ id: 'seed.t1', number: toolStore.value.peek()[0]!.number })));
  const field = () => one(render(), byAttr('data-tool-field', 'number'));
  fire(field(), 'onInput', '3');
  expect(field().props['value']).toBe('3');
  fire(field(), 'onChange', '3');
  expect(field().props).toMatchObject({ value: '1', 'aria-invalid': 'true' });
  expect(text(one(render(), byAttr('role', 'alert')))).toContain('T3 is already');
  fire(field(), 'onChange', '12');
  expect(field().props['value']).toBe('12');
  expect(field().props['aria-invalid']).toBeUndefined();
  expect(all(render(), byAttr('role', 'alert'))).toHaveLength(0);
});

it.each(['simple', 'advanced'] as const)('saves valid bed measurements and reports progress in %s mode', level => {
  machineStore.set([machine]);
  uiLevel.set(level);
  const current = () => machineStore.value.peek()[0]!;
  const render = replay(() => rootUntil(BedSection({ machine: current() }), [ContextHelp, BedGridForm]));
  const change = (label: string, value: string) => fire(one(render(), byAttr('aria-label', label + ', bed')), 'onChange', value);
  expect(render().props['data-bed']).toBe('placeholder');
  change('Thickness', '0');
  change('Width', '');
  expect(current().bed).toBeUndefined();
  expect(text(render())).toContain('Enter a valid positive number.');
  change('Width', '-5');
  expect(text(render())).toContain('Enter a valid positive number.');
  expect(current().bed).toBeUndefined();
  change('Width', '0.5');
  expect(text(render())).toContain('Enter at least 1 mm.');
  change('Bed top, machine Z', '-100001');
  expect(text(render())).toContain('Enter at least -100000 mm.');
  change('Width', '350');
  change('Depth', '250');
  change('Thickness', '12.5');
  change('Bed top, machine Z', '-15.2');
  expect(current().bed).toMatchObject({ width: 350, depth: 250, thickness: 12.5, toMachine: { z: -15.2 }, revision: 4 });
  expect(render().props['data-bed']).toBe('measured');
  expect(text(one(render(), byAttr('role', 'status')))).toBe(level === 'advanced' ? 'Saved · bed revision 4' : 'Saved');
  change('Bed top, machine Z', '50');
  expect(current().bed?.toMachine.z).toBe(50);
  // The stored number again takes a refusal away, and leaves "Saved" where it is.
  const width = () => one(render(), byAttr('aria-label', 'Width, bed'));
  const saved = text(one(render(), byAttr('role', 'status')));
  type(width, '350');
  expect(text(one(render(), byAttr('role', 'status')))).toBe(saved);
  type(width, '-5');
  expect(text(render())).toContain('Enter a valid positive number.');
  type(width, '350');
  expect(all(render(), byAttr('role', 'status'))).toHaveLength(0);
  expect(current().bed?.revision).toBe(5);
});

it('arrow keys that end on the stored number take a refusal away', () => {
  machineStore.set([machine]);
  const render = replay(() => rootUntil(BedSection({ machine: machineStore.value.peek()[0]! }), [ContextHelp, BedGridForm]));
  const top = () => one(render(), byAttr('aria-label', 'Bed top, machine Z, bed'));
  type(top, 'abc');
  expect(all(render(), byAttr('role', 'status'))).toHaveLength(1);
  const input = { value: String(top().props['defaultValue']) };
  const send = (event: string, key = '') => (top().props[event] as (e: object) => void)({ currentTarget: input, key, preventDefault: vi.fn() });
  send('onKeyDown', 'ArrowUp');
  send('onKeyDown', 'ArrowDown');
  send('onBlur');
  expect(all(render(), byAttr('role', 'status'))).toHaveLength(0);
});

it('the hole grid judges the numbers in its fields, also before the field is left', () => {
  const render = replay(() => rootUntil(BedGridForm({ machine: { ...machine, templateId: 'xcarve' } }), [ContextHelp]));
  const count = (label: string) => () => one(render(), byAttr('aria-label', `${label}, hole grid`));
  const note = () => all(render(), byAttr('data-bed', 'outside-holes')).map(text).join('');
  const saveOff = () => one(render(), byAttr('data-action', 'bed-grid-save')).props['disabled'];
  const expected = (rows: number) => outsideBedHoleNote({ ...bedOf(machine), holes: gridHoles({ ...XCARVE_HOLE_GRID, columns: 12, rows }) });
  type(count('Holes per row (X)'), '12');
  const before = note();
  const input = { value: '13' };
  const send = (event: string, key = '') => (count('Rows (Y)')().props[event] as (e: object) => void)({ currentTarget: input, key, preventDefault: vi.fn() });
  send('onInput');
  expect(note()).toBe(expected(13));
  expect(note()).not.toBe(before);
  send('onKeyDown', 'ArrowUp');
  expect(note()).toBe(expected(14));
  input.value = '13.5';
  send('onInput');
  expect(saveOff()).toBe(true);
  input.value = '13';
  send('onInput');
  expect(saveOff()).toBe(false);
  // Text that is no number counts as the stored one, which comes back on leaving.
  input.value = '1o';
  send('onInput');
  expect(note()).toBe(before);
  // Once left, the typed number is the grid's own: a change of units converts it once.
  type(count('Rows (Y)'), '13');
  fire(one(render(), byAttr('data-action', 'bed-grid-in')), 'onClick');
  expect(note()).toBe(expected(13));
});

it('a pitch that was typed and left is converted with the rest of the hole grid', () => {
  const render = replay(() => rootUntil(BedGridForm({ machine: { ...machine, templateId: 'xcarve' } }), [ContextHelp]));
  const note = () => all(render(), byAttr('data-bed', 'outside-holes')).map(text).join('');
  // Every hole fits at 10 mm. Read as 10 inches, some would not.
  type(() => one(render(), byAttr('aria-label', 'Pitch X, hole grid, mm')), '10');
  expect(note()).toBe('');
  fire(one(render(), byAttr('data-action', 'bed-grid-in')), 'onClick');
  expect(Number(one(render(), byAttr('aria-label', 'Pitch X, hole grid, in')).props['defaultValue'])).toBeCloseTo(10 / 25.4, 9);
  expect(note()).toBe('');
});

it('the tool heading and the catalog line never say TNaN', () => {
  const tool = { ...SEED_TOOLS[0]!.tool, partNumber: 'M42', manufacturer: 'Maker' };
  const drawn = (props: Partial<Parameters<typeof ToolModal>[0]>) => replay(() => {
    let el: El | undefined;
    renderToString(h(() => { el = rootUntil(ToolModal({ entry: null, onClose: vi.fn(), ...props }), [ContextHelp, ToolShapeTab, ToolDetailsTab, ToolBuyTab, ToolCuttingTab]); return null; }, null));
    return el!;
  });
  const enter = (render: () => El, n: number) => (one(render(), (el) => el.tag === 'ToolShapeTab').props['onNumber'] as (value: number) => void)(n);
  const { number } = SEED_TOOLS[0]!;
  const edit = drawn({ entry: SEED_TOOLS[0]! });
  const heading = () => text(one(edit(), byAttr('id', 'tool-modal-title')));
  enter(edit, NaN);
  expect(heading()).toContain(`Edit T${number} `);
  enter(edit, 41);
  expect(heading()).toContain('Edit T41 ');
  state.fields = [];
  const add = drawn({ catalog: tool, initialNumber: 33 });
  enter(add, NaN);
  expect(text(one(add(), byAttr('class', 'catalog-banner')))).toContain('It becomes T33.');
});

it('a tool number that is no number stays in the field until it is corrected', () => {
  let number = 7;
  const field = replay(() => root(ToolNumberInput({ number, onNumber: (n) => { number = n; } })));
  const leave = (typed: string) => { fire(field(), 'onInput', typed); fire(field(), 'onChange', typed); };
  leave('2,5');
  expect(field().props['value']).toBe('2,5');
  expect(number).toBeNaN();
  leave('12');
  expect([field().props['value'], number]).toEqual(['12', 12]);
});

it('requests an account project only on open, reports failure and retries', async () => {
  const open = vi.spyOn(projectDownload, 'open').mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(undefined);
  const item = project();
  const render = replay(() => rootUntil(AccountProject({ project: item }), [DownloadProject]));
  const button = () => one(render(), e => e.tag === 'button');
  expect(text(render())).toContain(item.name);
  expect(open).not.toHaveBeenCalled();
  fire(button(), 'onClick');
  expect(open).toHaveBeenCalledWith(item.id);
  expect(button().props['disabled']).toBe(true);
  expect(text(button())).toBe('Downloading…');
  await vi.waitFor(() => expect(button().props['disabled']).toBe(false));
  expect(text(one(render(), byAttr('role', 'status')))).toContain('try again');
  fire(button(), 'onClick');
  expect(all(render(), byAttr('role', 'status'))).toHaveLength(0);
  await vi.waitFor(() => expect(text(button())).toBe('Open project'));
  expect(open).toHaveBeenCalledTimes(2);
});

it('keeps the last valid travel and explains a refused measurement', () => {
  const old = selectedMachineStore.value.peek();
  machineStore.set([machine]);
  selectedMachineStore.set(machine.id);
  try {
    const render = replay(() => rootUntil(MyMachine({ model: null, onView: vi.fn() }), [MachineArt, MachineAxesField, MachineCoolantField, BedSection, ContextHelp]));
    fire(one(render(), el => el.tag === 'button' && text(el) === 'Edit'), 'onClick');
    const travel = () => one(render(), el => el.tag === 'input' && el.props.defaultValue === '50');
    type(travel, '-10');
    expect(machineStore.value.peek()[0]?.travel.z).toBe(50);
    expect(text(render())).toContain('Enter a valid positive number.');
    type(travel, '50');
    expect(text(render())).not.toContain('Enter a valid positive number.');
    type(travel, '-10');
    expect(text(render())).toContain('Enter a valid positive number.');
    fire(travel(), 'onChange', '80');
    expect(machineStore.value.peek()[0]?.travel.z).toBe(80);
    expect(text(render())).not.toContain('Enter a valid positive number.');
  } finally { selectedMachineStore.set(old); }
});

it('detaches only the board, and deleting after confirmation never selects a different machine', () => {
  const old = selectedMachineStore.value.peek();
  const bound = { ...machine, boardId: 'my-board' };
  const other = { ...machine, id: 'other' };
  machineStore.set([bound, other]);
  selectedMachineStore.set(machine.id);
  try {
    const render = replay(() => rootUntil(MyMachine({ model: null, onView: vi.fn() }), [MachineArt, MachineAxesField, MachineCoolantField, BedSection, ContextHelp]));
    const click = (label: string) => fire(one(render(), el => el.tag === 'button' && text(el) === label), 'onClick');
    click('Edit');
    click('Detach board');
    expect(machineStore.value.peek()[0]).not.toHaveProperty('boardId');
    expect(machineStore.value.peek()[0]?.bed).toEqual(machine.bed);
    expect(selectedMachineStore.value.peek()).toBe(machine.id);
    click('Delete machine…');
    expect(text(render())).toContain(`Delete ${machine.name}?`);
    expect(text(render())).not.toContain('Saved jobs keep their copy.');
    click('Cancel');
    expect(machineStore.value.peek()).toHaveLength(2);
    click('Delete machine…');
    click('Delete');
    expect(machineStore.value.peek()).toEqual([other]);
    expect(selectedMachineStore.value.peek()).toBeNull();
    expect(text(render())).toContain('No machine yet');
  } finally { selectedMachineStore.set(old); }
});

it('rechecks a busy machine before detaching or deleting from an older render', () => {
  const old = selectedMachineStore.value.peek();
  const bound = { ...machine, boardId: 'my-board' };
  machineStore.set([bound]);
  selectedMachineStore.set(bound.id);
  const model = createWorkspaceModel();
  try {
    const render = replay(() => rootUntil(MyMachine({ model, onView: vi.fn() }), [MachineArt, MachineAxesField, MachineCoolantField, BedSection, ContextHelp]));
    const button = (label: string) => one(render(), el => el.tag === 'button' && text(el) === label);
    fire(button('Edit'), 'onClick');
    const detach = button('Detach board');
    fire(button('Delete machine…'), 'onClick');
    const remove = button('Delete');
    model.jobStarting.value = true;
    fire(detach, 'onClick');
    fire(remove, 'onClick');
    expect(machineStore.value.peek()).toEqual([bound]);
    expect(button('Detach board').props.disabled).toBe(true);
    expect(button('Delete machine…').props.disabled).toBe(true);
  } finally { selectedMachineStore.set(old); }
});
