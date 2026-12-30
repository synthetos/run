import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { advisorProfiles, advisorRows, machineFields, setMachineFields, setOperationField } from '../src/workspace/advisorState.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { machineStore, selectedMachineStore } from '../src/workspace/libraryStores.ts';
import { jobStep, uiLevel } from '../src/workspace/jobWorkflow.ts';
import { SAMPLES } from '../src/workspace/samples.ts';
import { AnalyzeView } from '../src/workspace/views/AnalyzeView.tsx';
import { MachineCard } from '../src/workspace/views/analyze/MachineCard.tsx';
import { OperationCard } from '../src/workspace/views/analyze/OperationCard.tsx';
import { pageOrder, startPage } from '../src/workspace/views/analyze/pages.ts';
import { operationMark, resultRows, suggestion } from '../src/workspace/views/analyze/results.ts';
import { useAnalysis } from '../src/workspace/views/useAnalysis.ts';
import { all, byAttr, one, root, text, type El } from './tree.ts';

const open = (source: string, name = 'job.nc') => {
  const bytes = new TextEncoder().encode(source);
  currentFile.value = { name, bytes, preview: analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result };
};
const plate = () => open(SAMPLES.find(s => s.id === 'mounting-plate')!.text(), 'mounting-plate.nc');
const page = () => renderToString(h(() => h(AnalyzeView, { analysis: useAnalysis(null), onView: () => {} }), null));
/** Expand a component that uses hooks into plain elements. */
function tree(component: () => unknown): El {
  let found: El | undefined;
  renderToString(h(() => { found = root(component() as never); return null; }, null));
  return found!;
}
function type(input: El, value: string) {
  (input.props['onInput'] as (e: unknown) => void)({ currentTarget: { value } });
  (input.props['onBlur'] as () => void)();
}
const router = { frame: 'hobby', spindle: 'dial-router', minRpm: '10000', maxRpm: '30000', powerKw: '1.2', xy: '5000', z: '1000', dial: '1=10000,2=14000,3=18000,4=22000,5=26000,6=30000' };

beforeEach(() => {
  machineStore.set([{ id: 'test', name: 'Test machine', templateId: 'custom', drive: 'screw', travel: { x: 300, y: 300, z: 100 }, spindle: 'Router', createdAt: '2026-11-03' }]);
  selectedMachineStore.set('test');
});
afterEach(() => { currentFile.value = null; advisorProfiles.set({}); });

it('asks every machine fact in one card, with no answer guessed', () => {
  const card = tree(() => MachineCard({ footer: null }));
  for (const name of ['frame', 'spindle', 'minRpm', 'maxRpm', 'powerKw']) one(card, byAttr('data-advisor-field', name));
  expect(all(card, byAttr('aria-pressed', true as never))).toEqual([]);
  expect(all(card, byAttr('data-advisor-field', 'dial'))).toEqual([]);
  expect(one(card, byAttr('data-advisor-field', 'powerKw')).props['placeholder']).toBe('On its label');
});

it('fills the dial table from the typed range, and keeps one typed speed until it is reset', () => {
  setMachineFields({ spindle: 'dial-router', minRpm: '10000' });
  type(one(tree(() => MachineCard({ footer: null })), byAttr('data-advisor-field', 'maxRpm')), '30000');
  expect(machineFields.value['dial']).toBe(router.dial);
  type(one(tree(() => MachineCard({ footer: null })), byAttr('data-advisor-field', 'dial-3')), '17000');
  expect(machineFields.value['dial']).toBe(router.dial.replace('3=18000', '3=17000'));
  const edited = tree(() => MachineCard({ footer: null }));
  expect(text(one(edited, byAttr('data-analyze', 'dial-note')))).toBe('Position 3 set by you.');
  (one(edited, byAttr('data-action', 'dial-reset')).props['onClick'] as () => void)();
  expect(machineFields.value['dial']).toBe(router.dial);
});

it('never saves a dial speed outside the range or a highest speed below the lowest', () => {
  setMachineFields(router);
  const card = tree(() => MachineCard({ footer: null }));
  type(one(card, byAttr('data-advisor-field', 'dial-2')), '99999');
  type(one(card, byAttr('data-advisor-field', 'maxRpm')), '900');
  type(one(card, byAttr('data-advisor-field', 'powerKw')), '0');
  expect(machineFields.value).toEqual(router);
});

it('starts on what the file needs first', () => {
  const inputs = { blocked: false, fixes: true, advanced: false, machineReady: false, needsTool: [false, false] };
  expect(startPage(inputs)).toBe('machine');
  expect(startPage({ ...inputs, blocked: true })).toBe('fixes');
  expect(startPage({ ...inputs, needsTool: [false, true] })).toBe('op-1');
  expect(startPage({ ...inputs, machineReady: true })).toBe('op-0');
  expect(startPage({ ...inputs, machineReady: true, needsTool: [] })).toBe('machine');
  expect(pageOrder(inputs)).toEqual(['fixes', 'machine', 'op-0', 'op-1']);
  expect(pageOrder({ ...inputs, fixes: false, advanced: true })).toEqual(['machine', 'op-0', 'op-1', 'details']);
});

it('lists the machine and each named operation, and shows one card', () => {
  plate();
  const html = page();
  for (const name of ['Spindle and frame', 'Drill mounting holes', 'Clear the centre pocket', 'Cut out with tabs']) expect(html).toContain(name);
  expect(html).toContain('Answer once for this machine.');
  expect(html).toContain('Check the operations');
  expect(html).not.toContain('data-advisor-operation');
  expect(html).not.toContain('To check cutting speeds');
});

it('takes the kind of cut from the name until the user changes it, and never the depth or stepover', () => {
  plate();
  setMachineFields(router);
  const [drill, pocket] = advisorRows.value;
  expect(drill!.problem).toBe('Enter depth of cut and stepover from the CAM setup.');
  expect(page()).toContain('from the name');
  for (const [key, value] of [['ap', '2'], ['coolant', 'none']] as const) setOperationField(drill!.operation.id, key, value);
  expect(advisorRows.value[0]!.context?.operation).toMatchObject({ kind: 'drill', ap: 2 });
  setOperationField(pocket!.operation.id, 'kind', 'slot');
  for (const [key, value] of [['ap', '1'], ['ae', '1.3'], ['coolant', 'none']] as const) setOperationField(pocket!.operation.id, key, value);
  expect(advisorRows.value[1]!.context?.operation).toMatchObject({ kind: 'slot', ap: 1, ae: 1.3 });
});

it('shows results without an ok mark or a suggestion while the data is a placeholder', () => {
  plate();
  setMachineFields(router);
  const id = advisorRows.value[1]!.operation.id;
  for (const [key, value] of [['ap', '1'], ['ae', '1.3'], ['coolant', 'air']] as const) setOperationField(id, key, value);
  const row = advisorRows.value[1]!;
  if (row.plan?.ok !== true) throw new Error(row.problem ?? 'no plan');
  expect(row.plan.provenance.placeholder).toBe(true);
  const rows = resultRows(row, 'MDF', [{ setting: '3', rpm: 18000 }]);
  expect(rows.slice(0, 2).map(r => [r.label, r.value, r.unit])).toEqual([['Feed', '1\u2009500', 'mm/min'], ['Spindle', '18\u2009000', 'rpm, dial 3']]);
  expect(rows.map(r => r.mark)).not.toContain('ok');
  expect(operationMark(row)).not.toBe('ok');
  expect(suggestion(row)).toBeNull();
  // The same result from sourced data may be marked, and a low chip load says so in words.
  const plan = { ...row.plan, provenance: { ...row.plan.provenance, placeholder: false } };
  expect(resultRows({ ...row, plan }, 'MDF', [])[0]!.mark).toBe('ok');
  const comparison = { ...plan.comparison!, verdict: 'rubbing' as const, fz: 0.001, checks: plan.comparison!.checks.map(c => c.kind === 'rubbing' ? { ...c, status: 'fail' as const } : c) };
  const low = { ...row, plan: { ...plan, comparison } };
  expect(resultRows(low, 'MDF', []).find(r => r.key === 'chip')).toMatchObject({ mark: 'warn', words: expect.stringMatching(/^Low for MDF: [\d.]+ to [\d.]+$/) as string });
  expect(suggestion(low)).toMatch(/^Try .+ mm\/min at .+ rpm\. Change it in your CAM program and save the file again\.$/);
});

it('leaves an empty answer to its own field, and never asks a drill for a stepover', () => {
  plate();
  setMachineFields(router);
  const card = () => {
    const row = advisorRows.value[0]!;
    return renderToString(h(OperationCard, { row, number: 1, material: 'MDF', advanced: false, footer: null, onMachine: () => {} }));
  };
  expect(advisorRows.value[0]!.problem).not.toBeNull();
  expect(card().toLowerCase()).not.toContain('stepover');
  expect(card()).not.toContain('data-advisor="needs-input"');
  for (const [key, value] of [['ap', '2'], ['coolant', 'none']] as const) setOperationField(advisorRows.value[0]!.operation.id, key, value);
  expect(card()).toContain('From placeholder data. Not advice yet.');
});

it('counts the file’s lines only in Advanced', () => {
  plate();
  expect(page()).not.toContain('data-fact="lines"');
  uiLevel.set('advanced');
  try { expect(page()).toContain('data-fact="lines"'); } finally { uiLevel.set('simple'); }
});

it('goes back to the Job step it came from', () => {
  plate();
  const onView = vi.fn();
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  jobStep.value = 'check';
  const view = tree(() => AnalyzeView({ analysis: useAnalysis(null), onView }));
  (one(view, byAttr('data-action', 'analyze-back')).props['onClick'] as () => void)();
  expect(onView).toHaveBeenCalledWith('job');
  expect(jobStep.value).toBe('check');
  vi.unstubAllGlobals();
});
