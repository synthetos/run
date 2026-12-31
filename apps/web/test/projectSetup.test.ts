import { byAttr, root, one, text } from './tree.ts';
import { uiLevel } from '../src/workspace/jobWorkflow.ts';
import { bedOf } from '../src/workspace/machineBeds.ts';
import { machineStore } from '../src/workspace/libraryStores.ts';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { SetupSection } from '../src/projects/projectSetupTab.tsx';
import { JobBedEditor, JobSetupPanel } from '../src/workspace/views/SetupView.tsx';
import { activeJobStore, withMachine, withSetup } from '../src/workspace/jobModel.ts';
import { describe, expect, it } from 'vitest';
import { BUILTIN_MATERIALS } from '@synthetos/library';
import { EMPTY_SETUP, type Project } from '../src/projects/store.ts';
import { projectSetupForJob, setupDescription } from '../src/projects/setupForJob.ts';
import { chooseProjectSetup, pendingSetupChoice } from '../src/projects/setupChoice.ts';
import { newDraftJob } from '../src/workspace/jobModel.ts';
import type { MachineProfile } from '../src/workspace/library.ts';
const clock = { now: () => new Date('2026-11-13'), newId: () => 'job' };
const machine: MachineProfile = { id: 'mill', name: 'My mill', templateId: 'custom', drive: 'screw', travel: { x: 400, y: 400, z: 100 }, spindle: '', createdAt: '', revision: 2 };
const hardwood = BUILTIN_MATERIALS.find(m => m.id === 'builtin.hardwood')!;
const records = { machines: [machine], materials: BUILTIN_MATERIALS };

it('keeps recorded choices visible when a material changed and a cutter disappeared', () => {
  const setup = { ...EMPTY_SETUP, material: { id: hardwood.id, version: 999, name: 'Old wood' },
    tools: [{ id: 'mine.removed', version: 1, name: 'Old cutter', number: 7 }] };
  const html = renderToString(h(SetupSection, { project: project(setup), onView: () => undefined }));
  expect(html).toContain('Old wood (recorded version unavailable)');
  expect(html).toContain('T7 Old cutter (recorded version unavailable)');
});
const project = (setup: Project['setup']): Project => ({ v: 1, id: 'p', name: 'Bracket', description: '', cover: null, images: [], files: [], links: [], setup, jobs: [], tags: [], createdAt: '', updatedAt: '' });
describe('project setup resolution', () => {
  it('applies machine, actual stock dimensions and material', () => {
    const job = newDraftJob(clock);
    const result = projectSetupForJob(project({ ...EMPTY_SETUP, machine: { id: machine.id, name: machine.name, version: 2 }, stock: { id: 'stock', name: 'Block 90 × 80 × 10 mm' }, stockSnapshot: { ...job.setup.stock, width: 90, depth: 80, thickness: 10 }, material: { id: hardwood.id, name: hardwood.name, version: hardwood.version } }), job, records, clock);
    expect(result.job.machine).toMatchObject({ id: machine.id, revision: 2 });
    expect(result.job.setup.stock).toMatchObject({ width: 90, depth: 80, thickness: 10, materialRef: { id: hardwood.id, version: hardwood.version } });
    expect(result.note).toBe('From project Bracket: Hardwood (oak, maple), Block 90 × 80 × 10 mm, My mill.');
    expect(result.differs).toBe(true);
  });
  it('applies a partial setup and preserves unspecified choices', () => {
    const job = newDraftJob(clock);
    expect(job.setup.stock.materialRef.id).toBe('builtin.mdf');
    const result = projectSetupForJob(project({ ...EMPTY_SETUP, material: { id: hardwood.id, name: hardwood.name } }), job, records, clock);
    expect(result.job.setup.stock.width).toBe(job.setup.stock.width);
    expect(result.job.machine).toBeNull();
    expect(result.job.setup.stock.materialRef.id).toBe(hardwood.id);
  });
  it('names deleted and older records and description-only stock, never guessing', () => {
    const job = newDraftJob(clock);
    const result = projectSetupForJob(project({ ...EMPTY_SETUP, machine: { id: machine.id, name: 'Old mill', version: 1 }, material: { id: hardwood.id, version: 999, name: 'Old hardwood' }, stock: { id: 'stock', name: 'Old block' } }), job, records, clock);
    expect(result.job).toBe(job);
    expect(result.note).toContain('Old hardwood (recorded version unavailable)');
    expect(result.note).toContain('Old mill (recorded version unavailable)');
    expect(result.note).toContain('Old block (dimensions not recorded)');
    expect(setupDescription(job, { machines: [], materials: [] })).toContain('unavailable');
  });
  it('an empty project does not change the job or emit a misleading note', () => {
    const job = newDraftJob(clock);
    expect(projectSetupForJob(project(EMPTY_SETUP), job, records, clock)).toEqual({ job, differs: false, note: '' });
  });
  it('asks once and cancels an obsolete choice', async () => {
    const old = chooseProjectSetup('Hardwood', 'Aluminium');
    const current = chooseProjectSetup('Hardwood', 'MDF');
    expect(await old).toBe('cancel');
    expect(pendingSetupChoice.value?.job).toBe('MDF');
    pendingSetupChoice.value?.answer('project');
    expect(await current).toBe('project');
    expect(pendingSetupChoice.value).toBeNull();
  });
});

it('a missing material cannot silently display the first option (Aluminium)', () => {
  const before = activeJobStore.value.value;
  const job = newDraftJob(clock);
  try {
    activeJobStore.value.value = withSetup(job, { stock: { ...job.setup.stock, materialRef: { id: 'deleted-hardwood', version: 2 } } }, clock);
    const html = renderToString(h(JobSetupPanel, { step: 'stock', locked: false }));
    expect(html).toContain('selected value="missing/deleted-hardwood/2"');
    expect(html).toContain('deleted-hardwood version 2 (unavailable)');
  } finally { activeJobStore.value.value = before; }
});

it('names the reviewed revision with the current name and never compares an archived machine', () => {
  const before = activeJobStore.value.value;
  const list = machineStore.value.value;
  const render = () => renderToString(h(JobBedEditor, null));
  try {
    activeJobStore.value.value = withMachine(newDraftJob(clock), machine, clock);
    machineStore.value.value = [];
    expect(render()).not.toContain('Saved: the same bed');
    expect(render()).toContain('My mill, revision 2 (recorded version unavailable)');
    machineStore.value.value = [{ ...machine, name: 'Updated', revision: 3 }];
    expect(render()).toContain('Updated, revision 2 (recorded version unavailable)');
    expect(render()).toContain('value="mill">Updated');
    expect(activeJobStore.value.value.machine?.revision).toBe(2);
  } finally { activeJobStore.value.value = before; machineStore.value.value = list; }
});

it('a newer profile keeps the changed-bed explanation and the original pinned revision', () => {
  const before = activeJobStore.value.value, list = machineStore.value.value, level = uiLevel.value.value;
  const render = () => renderToString(h(JobBedEditor, null));
  try {
    const bed = bedOf(machine);
    activeJobStore.value.value = withMachine(newDraftJob(clock), machine, clock);
    machineStore.value.value = [{ ...machine, revision: 3, bed: { ...bed, width: bed.width + 10, revision: bed.revision + 1 } }];
    uiLevel.value.value = 'simple';
    expect(render()).toContain('My mill’s bed has changed since this job was planned.');
    expect(render()).toContain('Use the machine’s new bed');
    expect(render()).toContain('My mill, revision 2 (recorded version unavailable)');
    uiLevel.value.value = 'advanced';
    expect(render()).toContain(`Pinned from My mill, bed revision ${bed.revision} (the machine now has revision ${bed.revision + 1}).`);
    machineStore.value.value = [];
    expect(render()).toContain('data-bed="owner">My mill, revision 2 (recorded version unavailable)');
  } finally { activeJobStore.value.value = before; machineStore.value.value = list; uiLevel.value.value = level; }
});
it('cannot save a placeholder stock with no job open', () => {
  const before = activeJobStore.value.value;
  const p = project(EMPTY_SETUP);
  const button = () => one(root(SetupSection({ project: p, onView: () => {} })), byAttr('data-action', 'project-use-stock'));
  try {
    activeJobStore.value.value = null;
    expect(button().props['disabled']).toBe(true);
    expect(button().props['title']).toBe('No job is open yet.');
    expect(text(button())).toBe('Use the stock from Job');
    expect(button().props['onClick']).toBeUndefined();
    activeJobStore.value.value = newDraftJob(clock);
    expect(button().props['disabled']).toBe(false);
    expect(button().props['onClick']).toBeTypeOf('function');
  } finally { activeJobStore.value.value = before; }
});
