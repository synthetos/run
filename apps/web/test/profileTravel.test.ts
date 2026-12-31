import { h } from 'preact';
import { afterEach, expect, it } from 'vitest';
import { bedOf, machineStore, selectedMachineStore, type MachineProfile } from '../src/workspace/library.ts';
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
const measured = { ...bedOf(defaults), revision: 3, width: 410, thickness: 28 };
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

it.each([{ ...defaults, templateId: 'xcarve' }, { ...defaults, travel: { ...travel, x: 410 } }, { ...defaults, bed: measured }])(
  'binding preserves an example or edited travel or bed %#', machine => {
    const { bind, saved } = setup(machine);
    bind();
    expect(saved().travel).toEqual(machine.travel);
    expect(saved().bed).toEqual(machine.bed);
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

function offer() {
  const machine = { ...defaults, templateId: 'xcarve', bed: measured };
  const { model, saved } = setup(machine);
  const panel = root(h('p', null, travelComparison(machine, model)));
  const apply = one(panel, el => el.tag === 'button' && text(el) === 'Use board travel').props['onClick'] as () => void;
  return { apply, model, saved };
}

it('uses board travel on request and preserves the bed thickness', () => {
  const { apply, saved } = offer();
  apply();
  expect(saved()).toMatchObject({ revision: 2, travel: { x: 150, y: 150, z: 75 },
    bed: { revision: 4, width: 150, depth: 150, thickness: 28, toMachine: { z: -75 } } });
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
