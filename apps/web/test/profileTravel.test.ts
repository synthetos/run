import { h } from 'preact';
import { afterEach, expect, it } from 'vitest';
import { bedOf, machineStore, selectedMachineStore, type MachineBed, type MachineProfile } from '../src/workspace/library.ts';
import { createWorkspaceModel } from '../src/workspace/model.ts';
import { MachineAxesField } from '../src/workspace/views/MachineAxesField.tsx';
import { travelComparison } from '../src/workspace/views/MyMachine.tsx';
import { snap, view } from './runMotionHarness.ts';
import { one, root, text } from './tree.ts';

const travel = { x: 500, y: 500, z: 80 };
const defaults: MachineProfile = {
  id: 'm', name: 'Mill', templateId: 'custom', drive: 'any', travel, revision: 1,
  spindle: '', createdAt: '2026-12-30T00:00:00.000Z',
};
const limits = { xam: 1, yam: 1, zam: 1, xtn: 0, xtm: 150, ytn: -150, ytm: 0, ztn: -75, ztm: 0 };
const at = defaults.createdAt;
const placeholder = { ...bedOf(defaults), revision: 3, savedAt: at };
const measured: MachineBed = { ...placeholder, width: 410, thickness: 28,
  source: { kind: 'measured', note: 'Measured', at } };
const drawn: MachineBed = { ...placeholder, outline: [[0, 0], [500, 0], [0, 500]],
  source: { kind: 'drawing', file: 'bed.dxf', hash: 'abc', units: 'mm', scale: 1, at } };
afterEach(() => { machineStore.set([]); selectedMachineStore.set(null); });

function setup(machine = defaults, settings = limits, unit = 1, settingsEpoch = 1) {
  const model = createWorkspaceModel();
  machineStore.set([machine]);
  selectedMachineStore.set(machine.id);
  model.live.value = { ...view(snap()), readout: {
    settings, settingsEpoch, settingsUnit: unit, dialectId: 'tinyg-en', phase: { kind: 'recorded', hash: 'h' },
  } };
  const rootView = root(h(MachineAxesField, { machine, model }));
  const bind = one(rootView, el => el.tag === 'button' && text(el) === 'Use this board').props['onClick'] as () => void;
  return { bind, model, saved: () => machineStore.value.peek()[0]! };
}

it('binds an untouched Custom copy with board extents and its implied placeholder bed in one revision', () => {
  const { bind, saved } = setup();
  bind();
  expect(saved()).toMatchObject({ boardId: 'SIM-EN-0001', revision: 2, travel: { x: 150, y: 150, z: 75 } });
  expect(bedOf(saved())).toMatchObject({ width: 150, depth: 150, toMachine: { z: -75 }, source: { kind: 'placeholder' } });
});

it.each([{ ...defaults, templateId: 'xcarve' }, { ...defaults, travel: { ...travel, x: 410 } }, { ...defaults, bed: measured },
  { ...defaults, bed: { ...placeholder, thickness: 25 } }])(
  'binding preserves an example or edited travel or bed %#', machine => {
    const { bind, saved } = setup(machine);
    bind();
    expect(saved().travel).toEqual(machine.travel);
    expect(saved().bed).toEqual(machine.bed);
  });

it('binds a saved untouched setup placeholder to a bottom-zero board', () => {
  const { bind, saved } = setup({ ...defaults, bed: placeholder }, { ...limits, ztn: 0, ztm: 80 });
  bind();
  expect(saved()).toMatchObject({ travel: { x: 150, y: 150, z: 80 },
    bed: { revision: 4, width: 150, depth: 150, toMachine: { z: 0 } } });
});

it('converts inch limits before deriving a bed', () => {
  const { bind, saved } = setup(defaults, { ...limits, xtm: 5, ytn: -5, ztn: -2 }, 0);
  bind();
  expect(saved().travel).toEqual({ x: 127, y: 127, z: 50.8 });
});

it('does not adopt earlier connection values or disabled limits', () => {
  for (const r of [() => setup(defaults, limits, 1, 0), () => setup(defaults, { ...limits, yam: 0 })]) {
    const rig = r();
    rig.bind();
    expect(rig.saved().travel).toEqual(travel);
  }
});

function offer(bed: MachineBed = measured, settings = limits, unit = 1) {
  return offerFor({ ...defaults, templateId: 'xcarve', bed }, settings, unit);
}

function offerFor(machine: MachineProfile, settings: typeof limits, unit: number) {
  const { model, saved } = setup(machine, settings, unit);
  const panel = root(h('p', null, travelComparison(machine, model)));
  const apply = one(panel, el => el.tag === 'button' && text(el) === 'Use board travel').props['onClick'] as () => void;
  return { apply, model, saved };
}

it.each([measured, drawn, { ...placeholder, width: 480 },
  { ...placeholder, toMachine: { x: 0, y: 0, z: -30 } }])(
  'updates only travel for a measured, drawn or edited bed %#', bed => {
    const before = JSON.stringify(bed);
    const { apply, saved } = offer(bed);
    apply();
    expect(saved()).toMatchObject({ revision: 2, travel: { x: 150, y: 150, z: 75 } });
    expect(JSON.stringify(saved().bed)).toBe(before);
  });

it.each([
  { ztn: -80, ztm: 0, unit: 1, top: -80, span: 80 },
  { ztn: 0, ztm: 80, unit: 1, top: 0, span: 80 },
  { ztn: -1, ztm: 2, unit: 0, top: -25.4, span: 76.2 },
])('uses the lower Z limit for placeholder beds at first binding and explicit adoption %#', (
  { ztn, ztm, unit, top, span },
) => {
  const settings = { ...limits, xtm: 5, ytn: -5, ztn, ztm };
  const edge = unit === 1 ? 5 : 127;
  const first = setup(defaults, settings, unit);
  first.bind();
  expect(first.saved().travel.z).toBe(span);
  expect(bedOf(first.saved())).toMatchObject({ width: edge, depth: edge, toMachine: { z: top } });
  const explicit = offer(placeholder, settings, unit);
  explicit.apply();
  expect(explicit.saved().travel.z).toBe(span);
  expect(explicit.saved().bed).toMatchObject({ revision: 4, width: edge, depth: edge,
    toMachine: { z: top }, source: { kind: 'placeholder' } });
});

it('rechecks the connection and job before copying', () => {
  const { apply, model, saved } = offer();
  model.jobStarting.value = true;
  apply();
  expect(saved().revision).toBe(1);
  model.jobStarting.value = false;
  const readout = model.live.value!.readout;
  model.live.value = { ...view(snap({ epoch: 2 })), readout: { ...readout, settingsEpoch: 2 } };
  apply();
  expect(saved().revision).toBe(1);
});

it.each([
  { ztn: 0, ztm: 80, unit: 1, top: 0, scale: 1 },
  { ztn: -60, ztm: 20, unit: 1, top: -60, scale: 1 },
  { ztn: -3, ztm: 0.15, unit: 0, top: -76.2, scale: 25.4 },
])('keeps a board-derived placeholder in sync on a second Use board travel %#', ({ ztn, ztm, unit, top, scale }) => {
  const settings = { ...limits, ztn, ztm, xtm: 150 / scale, ytn: -150 / scale };
  const first = offer(placeholder, settings, unit);
  first.apply();
  expect(first.saved().bed).toMatchObject({ width: 150, depth: 150, toMachine: { z: top } });
  const second = offerFor(first.saved(), { ...settings, xtm: 200 / scale, ytn: -180 / scale }, unit);
  second.apply();
  expect(second.saved().travel).toMatchObject({ x: 200, y: 180 });
  expect(second.saved().bed).toMatchObject({ width: 200, depth: 180, toMachine: { z: top } });
});
