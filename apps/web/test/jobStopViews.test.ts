import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { stripStatus } from '../src/workspace/status.ts';
import { w12, w37 } from '@synthetos/safety';
import { JobStatus } from '../src/workspace/views/JobStatusCard.ts';
import { toolStore } from '../src/workspace/library.ts';
import { view } from './jobFixtures.ts';
import { captureRun, runTools, stripMachine } from '../src/workspace/run/reviewedRun.ts';
import { machineStore, selectedMachineStore } from '../src/workspace/libraryStores.ts';
import { machine } from './syncFixtures.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { beforeEach, expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { JobStopCard } from '../src/workspace/views/JobViews.ts';
import { job, liveModel, snap } from './jobFixtures.ts';
import { ToolResumeButton, toolResumeAsked } from '../src/workspace/views/run/toolResume.ts';
import { root, text } from './tree.ts';

beforeEach(() => { toolStore.value.value = SEED_TOOLS; });

it.each([['breakpoint', 'W43'], ['programStop', 'W17']] as const)('keeps the %s warning and disables Stop without a handler', (phase, warning) => {
  const { model, job: send } = liveModel(snap({ job: job({ phase, message: 'Stopped here' }) }));
  const panel = renderToString(h(JobStopCard, { model }));
  expect(panel).toContain(`data-safety="${warning}"`);
  expect(panel).not.toMatch(/job-resume|data-machine-control="job-stop"/);
  const html = renderToString(h(JobStopCard, { model, compact:true }));
  expect(html).toContain(`data-safety="${warning}"`);
  expect(html).toContain('data-action="job-resume"');
  expect(html).toMatch(/data-machine-control="job-stop" disabled/);
  expect(html.includes('Stopped here')).toBe(phase === 'breakpoint');
  expect(send).not.toHaveBeenCalled();
});

it('requires stop details and never infers a reported tool or a stopped spindle', () => {
  const phase = 'toolChange';
  const toolChange = { line: 5, tool: null, spindle: 'off' as const, speed: null, mist: false, flood: false, restartsSpindle: false, moved: false };
  const { model } = liveModel(snap({ job: job({ phase, toolChange }), live: { pos: {}, mpo: {} } }));
  const html = renderToString(h(JobStopCard, { model }));
  expect(html).toContain('Not reported');
  expect(html).toContain('the next tool');
  expect(html).toContain('wait until it has stopped');
  expect(html).not.toContain('tool-zero-z');
  expect(renderToString(h(JobStopCard, { model, onZeroZ: () => {} }))).toContain('tool-zero-z');
  for (const missing of ['refused', 'toolChange'] as const) {
    const empty = liveModel(snap({ job: job({ phase: missing }) }));
    expect(renderToString(h(JobStopCard, { model: empty.model }))).toBe('');
  }
});

it('keeps the reviewed cutter during a tool stop even after Library replacement', () => {
  const toolChange = { line: 5, tool: 1, spindle: 'off' as const, speed: null, mist: false, flood: false, restartsSpindle: false, moved: false };
  const { model } = liveModel(snap({ job: job({ phase: 'toolChange', startedAt: 3, toolChange }) }));
  const table = toolStore.value.value;
  try {
    captureRun(model, table, null);
    toolStore.set([]);
    const card = renderToString(h(JobStopCard, { model }));
    expect(card).toContain('3.175 mm');
    expect(card).not.toContain('(3.175 mm)');
    model.live.value = view(snap({ job: job({ phase: 'done', endedAt: 5 }) }));
    expect(runTools.value).toEqual([]);
  } finally { toolStore.set(table); }
});

it('keeps the job’s bound machine in the strip until it ends', () => {
  const { model } = liveModel(snap({ job: job({ phase: 'paused', startedAt: 1 }) }));
  captureRun(model, [], { id: 'bench', name: 'Bench', revision: 2 });
  expect(stripMachine.value.name).toBe('Bench');
  model.live.value = view(snap({ job: job({ phase: 'done', endedAt: 5 }) }));
  expect(stripMachine.value.name).not.toBe('Bench');
});

it('a job with no bound machine keeps the chosen machine’s name and coolant in the strip', () => {
  const old = machineStore.value.peek();
  const selection = selectedMachineStore.value.peek();
  const { model } = liveModel(snap({ job: job({ phase: 'running', startedAt: 1 }) }));
  try {
    machineStore.value.value = [{ ...machine, id: 'm-chosen', name: 'My Shapeoko', coolant: 'flood' }, { ...machine, id: 'm-other', name: 'Bench' }];
    selectedMachineStore.value.value = 'm-chosen';
    captureRun(model, toolStore.value.value, null);
    expect(stripMachine.value).toEqual({ name: 'My Shapeoko', coolant: 'flood' });
    // A file from a project bound to another machine still shows its own machine.
    captureRun(model, toolStore.value.value, { id: 'm-other', name: 'Bench', revision: 1 });
    expect(stripMachine.value.name).toBe('Bench');
  } finally {
    model.live.value = view(snap({ job: job({ phase: 'done', endedAt: 5 }) }));
    machineStore.value.value = old;
    selectedMachineStore.value.value = selection;
  }
});

it('the strip names a tool change before the first executing line report', () => {
  const toolChange = { line: 5, tool: 1, spindle: 'off' as const, speed: null, mist: false, flood: false, restartsSpindle: false, moved: false };
  const s = snap({ base: 'PROGRAM_PAUSED', job: job({ phase: 'toolChange', toolChange, executing: null, acked: 1 }) });
  const strip = stripStatus(view(s), null);
  expect(strip.title).toBe('Tool change');
  expect(strip.readouts.find(r => r.label === 'Job')?.value).toBe('Tool change at line 5');
});

it('shows W37 once and names the Simple controls at the tool stop', () => {
  const toolChange = { line: 5, tool: 7, spindle: 'off' as const, speed: null, mist: false, flood: false, restartsSpindle: true, moved: false };
  const { model } = liveModel(snap({ job: job({ phase: 'toolChange', startedAt: 1, message: w37(), toolChange }) }));
  const card = renderToString(h(JobStopCard, { model }));
  expect(card).toContain('data-safety="W37"');
  expect(renderToString(h(JobStatus, { model }))).not.toContain('Tool change. The job is stopped');
  expect(card).not.toContain('Jog tab');
  expect(card).toContain('Zero Z: press Zero on the Z row.');
  // The Run step's card leaves Resume… to the panel's fixed footer; the inspector's compact card keeps its own.
  expect(card).not.toContain('data-action="tool-resume"');
  const rail = renderToString(h(JobStopCard, { model, compact: true }));
  expect(rail).toContain('data-safety="W37"');
  expect(rail).toContain('data-action="tool-resume"');
  expect(rail).not.toContain('tool-steps');
  expect(rail).not.toContain('job-facts');
  expect(renderToString(h(JobStopCard, { model, onZeroZ: () => {} }))).toContain('Zero Z on the new bit.');
});


it('Resume… in the footer asks C34 in the tool change card, and Cancel takes the question back', () => {
  const toolChange = { line: 5, tool: 7, spindle: 'off' as const, speed: null, mist: false, flood: false, restartsSpindle: true, moved: false };
  const { model, job: send } = liveModel(snap({ job: job({ phase: 'toolChange', startedAt: 1, message: w37(), toolChange }) }));
  try {
    const button = root(h(ToolResumeButton, null));
    expect(text(button)).toBe('Resume…');
    expect(button.props['class']).toBe('small primary');
    (button.props['onClick'] as () => void)();
    expect(toolResumeAsked.value).toBe(true);
    const card = renderToString(h(JobStopCard, { model }));
    expect(card).toContain('data-safety="C34"');
    expect(card).toContain('Resume with T7');
    expect(send).not.toHaveBeenCalled();
  } finally { toolResumeAsked.value = false; }
  expect(renderToString(h(JobStopCard, { model }))).not.toContain('data-safety="C34"');
});

it('keeps the executing tool and operation during a pause, even if the board read ahead', () => {
  const bytes = new TextEncoder().encode('G21\nT5 M6\nS10000 M3\nG1 X1 F300\nT1 M6\nM30');
  const preview = analyseBytes(bytes, {dialect:'tinyg-en', mode:'full'}).result;
  const saved = currentFile.value;
  try {
    currentFile.value = { bytes, name:'test.nc', preview };
    const facts = { ...preview.facts, operations:[{name:'Drill',line:2}] };
    for (const phase of ['running','paused'] as const) {
      const { model } = liveModel(snap({live:{tool:1},job:job({hash:preview.hash, phase, startedAt:2, executing:{n:4,line:4}})}));
      const html = renderToString(h(JobStatus, {model,facts}));
      expect(html).toContain('Cutting: Drill');
      expect(html).toContain('T5 · 5 mm carbide drill');
      expect(html).not.toContain('rpm');
    }
    const toolChange = {line:5, tool:1, spindle:'off' as const, speed:null, mist:false, flood:false, restartsSpindle:false, moved:false};
    const {model} = liveModel(snap({live:{tool:0},job:job({hash:preview.hash,phase:'toolChange',toolChange,startedAt:2})}));
    const stop = renderToString(h(JobStopCard,{model,onZeroZ:()=>{}}));
    expect(stop).toContain('None reported');
    expect(stop).toContain('5: T1 M6');
  } finally { currentFile.value = saved; }
});

it('shows the output warning alongside the job remedy after a lost closing answer', () => {
  const detail = 'The machine did not answer a command. Press Stop job, then acknowledge the fault.';
  const warning = "The spindle and coolant may still be on: use your E-stop or the controller's own stop.";
  const s = snap({ overlays: ['FAULT'], fault: { cause: 'stopNotConfirmed', detail },
    job: job({ phase: 'stopped', startedAt: 1, endedAt: 2, message: detail }),
    notices: { adviseEstop: true, motion: { kind: 'failed', outputWarning: true, text: warning } }, outputsMayBeOn: warning });
  expect(stripStatus(view(s), null)).toMatchObject({ stopPriority: true, text: warning });
  expect(renderToString(h(JobStatus, { model: liveModel(s).model }))).toContain(detail);
  expect(stripStatus(view(snap({ ...s, fault: { ...s.fault, detail: w12() } })), null).text).toBe(w12());
});
