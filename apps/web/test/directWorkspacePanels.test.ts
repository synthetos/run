import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it, vi } from 'vitest';
import { PreviewPanel } from '../src/preview/PreviewPanel.tsx';
import { Dock } from '../src/workspace/dock/Dock.tsx';
import { SEED_JOB } from '../src/workspace/jobModel.ts';
import { machineStore, selectedMachineStore } from '../src/workspace/library.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { JobStatus } from '../src/workspace/views/JobStatusCard.ts';
import { MyMachine } from '../src/workspace/views/MyMachine.tsx';
import { PlacePanel } from '../src/workspace/views/PlacePanel.ts';
import { ToolShapeFields } from '../src/workspace/views/ToolShapeFields.ts';
import { job, liveModel, snap } from './jobFixtures.ts';
import { machine } from './syncFixtures.ts';

it('links dock tabs to mounted panes and initially shows only G-code', () => {
  const html = renderToString(h(PreviewPanel, { spawn: null, layout: parts => h(Dock, { parts, model: null }) }));
  expect(html).toContain('No file open');
  for (const id of ['gcode', 'terminal', 'live', 'notes']) {
    const selected = id === 'gcode';
    expect(html).toContain(`id="dock-tab-${id}" aria-selected="${selected}" aria-controls="dock-pane-${id}"`);
    expect(html).toContain(`id="dock-pane-${id}" aria-labelledby="dock-tab-${id}"${selected ? '' : ' hidden'}>`);
  }
});

it('explains missing placement data and shows planned coordinates only in advanced mode', () => {
  const edit = vi.fn();
  const panel = (advanced: boolean, travel: string | null) => renderToString(h(PlacePanel, { job: SEED_JOB, edit, advanced, travel }));
  const simple = panel(false, null);
  expect(simple).toContain('Open a file to see its margins.');
  expect(simple).not.toContain('Travel is checked when a machine is connected and homed.');
  expect(simple).toContain('data-job="planned-zero"');
  expect(simple).not.toContain('place-machine-zero');
  const advanced = panel(true, 'Travel detail');
  expect(advanced).toContain('data-job="planned-zero"');
  expect(advanced).toContain('Travel detail');
  expect(edit).not.toHaveBeenCalled();
});

it('shows the reported stop line and progress even when more lines were acknowledged', () => {
  const { model, job: send } = liveModel(snap({ job: job({ phase: 'stopped', startedAt: 0, endedAt: 1,
    total: 20, sent: 18, acked: 16, executing: { n: 14, line: 40 }, stoppedAt: { n: 5, line: 12 } }) }));
  const html = renderToString(h(JobStatus, { model }));
  expect(html).toContain('aria-valuetext="Stopped at 25%"');
  expect(html).toContain('Stopped at file line 12');
  expect(html).toContain('18 of 20 commands sent');
  expect(html).not.toContain('16 of 20');
  expect(send).not.toHaveBeenCalled();
});

it('shows only the geometry fields for the selected tool type', () => {
  const base = SEED_TOOLS[0]!.tool;
  const fields = (type: 'drill' | 'v-bit') => {
    const tool = { ...base, type, geometry: { ...base.geometry, pointAngle: 118, vAngle: 60, tipWidth: 0 } };
    const html = renderToString(h(ToolShapeFields, { tool, set: vi.fn() }));
    return [...html.matchAll(/data-tool-field="([^"]+)"/g)].map(match => match[1]);
  };
  expect(fields('drill')).toEqual(['type', 'pointAngle', 'shank', 'stickout']);
  expect(fields('v-bit')).toEqual(['type', 'vAngle', 'tipWidth', 'shank', 'stickout']);
});

it('replaces the empty machine prompt with saved travel without implying a connection', () => {
  const machines = machineStore.value.value;
  const selected = selectedMachineStore.value.value;
  const render = () => renderToString(h(MyMachine, { model: null, onView: vi.fn() }));
  try {
    machineStore.value.value = [];
    selectedMachineStore.value.value = null;
    expect(render()).toContain('Choose Start from a machine.');
    machineStore.value.value = [machine];
    selectedMachineStore.value.value = machine.id;
    const html = render();
    expect(html).toContain(machine.name);
    expect(html).toContain('100 × 100 × 50 mm travel');
    expect(html).not.toContain('Board connected');
    expect(html).not.toContain('No machine yet');
  } finally {
    machineStore.value.value = machines;
    selectedMachineStore.value.value = selected;
  }
});

it('compares profile travel only with complete current limits in known units', () => {
  const machines = machineStore.value.value;
  const selected = selectedMachineStore.value.value;
  const { model } = liveModel(snap());
  const limits = { xam: 1, yam: 1, zam: 1, xtn: 0, xtm: 150, ytn: -150, ytm: 0, ztn: -75, ztm: 0 };
  const render = (settings: Record<string, number>, settingsUnit: number | null = 1) => {
    model.live.value = { ...model.live.value, readout: { dialectId: 'tinyg-en', phase: { kind: 'recorded', hash: 'settings' }, settings, settingsUnit, settingsEpoch: 1 } };
    return renderToString(h(MyMachine, { model, onView: vi.fn() }));
  };
  try {
    machineStore.value.value = [machine];
    selectedMachineStore.value.value = machine.id;
    expect(render(limits)).toContain('Profile travel 100 × 100 × 50 mm. Board travel 150 × 150 × 75 mm. Run checks the board’s limits.');
    expect(render({ ...limits, xtm: 5, ytn: -5, ztn: -2 }, 0)).toContain('Board travel 127 × 127 × 50.8 mm.');
    expect(render({ ...limits, xtm: 100, ytn: -100, ztn: -50 })).not.toContain('Profile travel');
    for (const partial of [{}, { ...limits, xtm: 0 }, { ...limits, ytn: -1000000 }, { ...limits, zam: 0 }]) {
      expect(render(partial)).not.toContain('Profile travel');
    }
    expect(render(limits, null)).not.toContain('Profile travel');
    expect(render(limits)).toContain('class="fine travel-comparison"');
    model.live.value = { ...model.live.value, readout: { ...model.live.value.readout, phase: { kind: 'reading' } } };
    const draw = () => renderToString(h(MyMachine, { model, onView: vi.fn() }));
    expect(draw()).toContain('class="fine travel-comparison"');
    expect(draw()).not.toContain('Profile travel');
    model.live.value = { ...model.live.value, apply: { kind: 'writing', steps: [], mode: 'apply', backupName: 'before.json' } };
    expect(render(limits)).toContain('class="fine travel-comparison"');
    expect(draw()).not.toContain('Profile travel');
    model.live.value = liveModel(snap({ overlays: ['STALE'] })).model.live.value;
    expect(render(limits)).not.toContain('Profile travel');
  } finally {
    machineStore.value.value = machines;
    selectedMachineStore.value.value = selected;
  }
});
