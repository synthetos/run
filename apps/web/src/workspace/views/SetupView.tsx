import { plannedJob, typeCorner } from '../zeroAdoption.ts';
import { StockPanel } from './stock/StockPanel.tsx';
import { reviewedMachine } from '../machineBeds.ts';
/**
 * The Setup view: the active job's machine, stock, fixture, clamps and bed
 * (WORKSPACE_FEATURES "Workholding and bed", "Stock and material";
 * FLOW_ANALYSIS §4). It edits the one Job record (workspace/jobModel.ts) the
 * Run view shows, and draws the one scene (preview/sceneModel.ts) with the
 * open file's path on it, through the same renderer as Run. A fixture
 * outline can come from a DXF or SVG file, parsed in this browser
 * (workspace/outline.ts); the file never leaves the computer.
 */
import { outsideBedHoleNote } from '../bedHoles.ts';
import { ContextHelp } from '../../shell/ContextHelp.tsx';
import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { allMaterials, bedIsPlaceholder, bedOf, doNotMachine, machineStore, material, materialLabels, saveMachineBed, selectedMachineStore, type MachineBed } from '../library.ts';
import { activeJob, bedBehind, jobSaved, reviseJob, SEED_JOB, updateActiveJob, withMachine, withSetup, type Job } from '../jobModel.ts';
import { field } from './numberField.ts';
import { stockWithCorner, stockWithPatch } from '../cornerPosition.ts';
import { PlacePanel } from './PlacePanel.ts';
import { executionLock } from '../fileBridge.ts';
import { passStock } from '../passedSteps.ts';
import type { ZeroBlock } from '../zeroAgain.ts';
import type { ZeroAsk } from '../zeroCard.ts';

type Stock = Job['setup']['stock'];

import { uiLevel, type JobStep } from '../jobWorkflow.ts';
import { bedTag, sameBed } from '../revisionWords.ts';
import { profileName } from '../profileName.ts';
export function FixtureThumb({ outline, holes }: { readonly outline: readonly (readonly [number, number])[]; readonly holes: readonly (readonly [number, number, number])[] }): ComponentChild {
  const w = Math.max(...outline.map((p) => p[0]), 1);
  const d = Math.max(...outline.map((p) => p[1]), 1);
  const path = outline.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)} ${(d - p[1]).toFixed(1)}`).join('') + 'Z';
  return h('svg', { class: 'fixture-thumb', viewBox: `-6 -6 ${w + 12} ${d + 12}`, 'aria-hidden': 'true' }, h('path', { d: path, class: 'ol' }), ...holes.slice(0, 200).map(([x, y, r], i) => h('circle', { cx: x, cy: d - y, r: Math.max(r, w / 120), key: String(i) })));
}

function bedSourceText(bed: MachineBed): string {
  const s = bed.source;
  if (s.kind === 'placeholder') return `Placeholder: ${s.note}`;
  if (s.kind === 'measured') return `Measured: ${s.note}`;
  return `From ${s.file} (${s.units}${s.scale === 1 ? '' : `, scale ${s.scale}`}).`;
}

/** `inStep`: the Stock step's own controls, where a changed value passes the step. */
function useSetup(inStep = false) {
  const job = plannedJob(activeJob.value) ?? SEED_JOB;
  const [receipt, setReceipt] = useState<{ job: string; machine: string | undefined; text: string } | null>(null);
  const bedNote = receipt?.job === job.id && receipt.machine === job.machine?.id ? receipt.text : null;
  const setBedNote = (text: string | null) => setReceipt(text === null ? null : { job: job.id, machine: job.machine?.id, text });
  const refused = (): boolean => executionLock.value !== null || activeJob.value?.id !== job.id;
  /** False when the edit was refused: such an edit passes no step. */
  const edit = (change: (job: Job) => Job): boolean => {
    if (refused()) return false;
    updateActiveJob(change);
    return true;
  };
  const passed = (): void => { if (inStep) passStock(job); };
  const setup = (patch: Partial<Job['setup']>): boolean => {
    if (!edit((j) => withSetup(j, patch))) return false;
    passed();
    return true;
  };
  // `job` may show the stock at the board's zero. Every edit starts from the stored stock, so that place is never saved.
  const setStock = (patch: Partial<Stock>): void => {
    if (edit((j) => withSetup(j, { stock: stockWithPatch(j.setup.stock, patch) }))) passed();
  };
  const setCorner = (axis: 'x' | 'y', at: number): void => {
    if (refused()) return;
    typeCorner(axis, (j) => withSetup(j, { stock: stockWithCorner(j.setup.stock, { [axis]: at }) }));
    passed();
  };
  const st = job.setup.stock;
  const machines = machineStore.value.value;
  const machine = job.machine === null ? null : (machines.find((m) => m.id === job.machine?.id) ?? null);
  const behind = bedBehind(job, machine);
  const advanced = uiLevel.value.value === 'advanced';
  const bed = job.setup.bed;
  const setBed = (patch: Partial<Pick<MachineBed, 'width' | 'depth' | 'thickness'>> & { readonly z?: number }): boolean => {
    setBedNote(null);
    const { z, ...dims } = patch;
    const at = new Date().toISOString();
    return setup({ bed: { ...bed, ...dims, toMachine: z === undefined ? bed.toMachine : { ...bed.toMachine, z }, source: { kind: 'measured', note: 'Entered in Setup.', at } } });
  };
  return {
    job, edit, setup, advanced,
    machines, machine, behind, bed, setBed, bedNote, setBedNote,
    st, setStock, setCorner,
  };
}

type Setup= ReturnType<typeof useSetup>;

function machinePicker({ job, machines, edit, setBedNote }: Setup): ComponentChild {
  const reviewed = job.machine && reviewedMachine(job.machine);
  return h(
    'div',
    { class: 'view-actions' },
    h(
      'label',
      { class: 'field inline' },
      h('span', null, 'Machine'),
      h(
        'span',
        { class: 'select-wrap' },
        h(
          'select',
          {
            'aria-label': 'Machine for this job',
            'data-setup': 'machine',
            disabled: machines.length === 0 && job.machine === null,
            value: reviewed?.unavailable ? 'missing/' + job.machine?.id : job.machine?.id ?? '',
            onChange: (e: Event) => {
              const id = (e.currentTarget as HTMLSelectElement).value;
              const m = machines.find((x) => x.id === id) ?? null;
              setBedNote(null);
              edit((j) => withMachine(j, m));
              if (m !== null) selectedMachineStore.set(m.id);
            },
          },
          h('option', { value: '' }, machines.length === 0 ? 'No saved machines' : 'No machine: the draft’s own bed'),
          reviewed?.unavailable ? h('option', { disabled: true, value: 'missing/' + job.machine?.id }, reviewed.label) : null,
          machines.map((m) => h('option', { key: m.id, value: m.id }, m.name)),
        ),
      ),
    ),
  );
}

function bedOwner({ job, advanced, behind, machine, machines, bed }: Setup): string {
  if (job.machine === null && machines.length === 0) return 'This draft has its own bed. Choose or create a machine to use its bed.';
  if (job.machine === null || job.setup.bedFrom === 'own') return 'This draft uses its own bed. Choose a machine to use its bed.';
  const reviewed = reviewedMachine(job.machine);
  if (machine === null) return reviewed.label;
  if (advanced) {
    const newer = behind ? ` (the machine now has revision ${bedOf(machine).revision})` : '';
    return `Pinned from ${reviewed.name}, bed revision ${bed.revision}${newer}.`;
  }
  if (behind) return `${reviewed.name}’s bed has changed since this job was planned.`;
  if (!sameBed(bed, bedOf(machine))) return `Unsaved changes: this job’s bed differs from ${reviewed.name}’s.`;
  return `Saved: the same bed as ${reviewed.name}’s.`;
}

function saveBed({ job, machine, bed, setBedNote, edit, advanced }: Setup): void {
  if (machine === null) return;
  if (executionLock.value !== null || activeJob.value?.id !== job.id) return;
  const saved = saveMachineBed(machine.id, { ...bed, width: bed.width, depth: bed.depth, thickness: bed.thickness, outline: bed.outline, holes: bed.holes, toMachine: bed.toMachine, source: bed.source });
  if (saved === null) setBedNote('The machine no longer exists.');
  else {
    const m = machineStore.value.value.find((x) => x.id === machine.id) ?? null;
    edit((j) => reviseJob(withMachine(j, m), {}));
    setBedNote(advanced ? `Saved bed revision ${saved.revision} to ${machine.name}. Other jobs keep their current bed.` : `Saved to ${machine.name}. Other jobs keep their current bed.`);
  }
}

function bedHeader(state: Setup): ComponentChild {
  const { job, bed, machine } = state;
  const placeholder = bedIsPlaceholder(bed);
  const tag = bedTag(bed, job.setup.bedFrom === 'own' ? null : profileName(machine));
  return h('header', null, h('h2', null, h(ContextHelp, { id: 'bed-source-help', label: 'Bed help', trigger: 'Bed' }, bedSourceText(bed), ' ',
    pinnedBed(state) ? bedOwner(state) + ' ' : null,
    bed.holeGrid === undefined ? null : `Hole grid measured by the owner. ${bed.holeGrid.description.offsetMeasured ? 'First-hole offset measured.' : 'First-hole offset not measured: measure this.'} Display only. `,
    'Bed coordinates start at the front-left corner of the bed’s top. Enter its height in machine coordinates.')), h('span', { class: `tag${placeholder ? '' : ' ok'}`, 'data-bed': placeholder ? 'placeholder' : bed.source.kind }, tag));
}

function pinnedBed(state: Setup): boolean {
  return state.advanced && !state.behind && state.machine !== null && state.job.machine !== null && state.job.setup.bedFrom !== 'own';
}

function bedSection(state: Setup): ComponentChild {
  const { job, bed, behind, machine, edit, advanced, setBed, bedNote } = state;
  return h(
    'section',
    { class: 'insp', 'data-setup': 'bed', 'data-setup-section': 'bed' },
    bedHeader(state),
    pinnedBed(state) ? null : h('p', { class: 'fine', 'data-bed': 'owner' }, bedOwner(state)),
    behind && machine !== null ? h('button', { type: 'button', class: 'small', 'data-action': 'job-take-bed', onClick: () => edit((j) => withMachine(j, machine)) }, advanced ? `Use the machine’s bed revision ${bedOf(machine).revision}` : 'Use the machine’s new bed') : null,
    h('div', { class: 'field-grid three' }, field('Width', bed.width, (width) => setBed({ width }), { step: 1, min: 1 }), field('Depth', bed.depth, (depth) => setBed({ depth }), { step: 1, min: 1 }), field('Thickness', bed.thickness, (thickness) => setBed({ thickness }))),
    h('div', { class: 'field-grid' }, field('Bed top, machine Z', bed.toMachine.z, (z) => setBed({ z }), { step: 0.1, min: -100000 })),
    outsideBedHoleNote(bed) === null ? null : h('p', { class: 'fine tone-warn', 'data-bed': 'outside-holes' }, outsideBedHoleNote(bed)),
    bed.outline === null ? null : h('p', { class: 'fine' }, `Outline from a drawing: ${bed.outline.length} points, ${bed.holes.length} holes.`),
    job.machine !== null && machine !== null
      ? h('button', { type: 'button', class: 'small', 'data-action': 'bed-save-machine', onClick: () => saveBed(state) }, advanced ? `Save as bed revision ${bedOf(machine).revision + 1}` : 'Save bed to machine')
      : null,
    bedNote === null ? null : h('p', { class: 'fine', role: 'status', 'data-bed': 'note' }, bedNote),
    jobSaved.value ? null : h('p', { class: 'fine tone-warn' }, 'Not saved: this browser blocks storage. Changes last for this page only.'),
  );
}

function materialField({ st, setStock }: Setup): ComponentChild {
  return h(
    'label',
    { class: 'field' },
    h('span', null, 'Material'),
    h(
      'span',
      { class: 'select-wrap' },
      h(
        'select',
        {
          value: allMaterials.value.some(v => v.material.id === st.materialRef.id && v.material.version === st.materialRef.version && !doNotMachine(v.material)) ? st.materialRef.id : `missing/${st.materialRef.id}/${st.materialRef.version}`,
          onChange: (e: Event) => {
            const m = material((e.currentTarget as HTMLSelectElement).value);
            if (m !== null) setStock({ materialRef: { id: m.id, version: m.version } });
          },
        },
        !allMaterials.value.some(v => v.material.id === st.materialRef.id && v.material.version === st.materialRef.version && !doNotMachine(v.material)) ? h('option', { value: `missing/${st.materialRef.id}/${st.materialRef.version}` }, `${st.materialRef.id} version ${st.materialRef.version} (unavailable)`) : null,
        allMaterials.value.filter((v) => !doNotMachine(v.material)).map((v) => h('option', { value: v.material.id, key: v.material.id }, materialLabels.value.get(v.material.id))),
      ),
    ),
  );
}


function stockSection(state: Setup): ComponentChild {
  const { job, st, setup, setStock } = state;
  const shape = job.setup.stockOutline === null
      ? h(
          'div',
          { class: 'shape-picker', role: 'group', 'aria-label': 'Stock shape' },
          (['block', 'round', 'sheet'] as const).map((shape) => h('button', { type: 'button', key: shape, class: st.shape === shape ? 'selected' : undefined, 'aria-pressed': st.shape === shape ? 'true' : 'false', onClick: () => setStock({ shape }) }, shape === 'block' ? 'Block' : shape === 'round' ? 'Round' : 'Sheet')),
        )
      : h('div', { class: 'fixture-item', 'data-setup': 'stock-outline' }, h(FixtureThumb, { outline: job.setup.stockOutline.outline, holes: job.setup.stockOutline.holes }), h('div', null, h('strong', null, 'Outline from a drawing'), h('small', null, `${job.setup.stockOutline.source.file} · ${Math.round(st.width)} × ${Math.round(st.depth)} mm`), h('button', { type: 'button', class: 'small quiet-link', 'data-action': 'stock-outline-remove', onClick: () => setup({ stockOutline: null }) }, 'Use a plain shape instead')));
  return h(StockPanel, { ...state, material: materialField(state), shape });
}

export function JobBedEditor(): ComponentChild {
  const state = useSetup();
  return h('details', { class: 'job-setup-panels', 'data-job-bed': true },
    h('summary', null, 'Bed for this job'),
    h('fieldset', { class: 'job-edit-fields', key: state.job.id, disabled: executionLock.value !== null },
      machinePicker(state), bedSection(state)));
}

/** Setup controls live beside the single Job scene; they never create another renderer. */
export function JobSetupPanel({ step, locked, travel = null, tooHigh = false, again = null, ask }: { readonly step: JobStep; readonly locked: boolean; readonly travel?: string | null; readonly tooHigh?: boolean; readonly again?: ZeroBlock | null; readonly ask?: ZeroAsk }): ComponentChild {
  const state = useSetup(true);
  const { job, advanced, edit } = state;
  const reason = locked ? 'Setup is locked while this job owns the machine.' : undefined;
  return h('div', { class: 'job-setup-panels', title: reason },
    locked ? h('p', { class: 'sr-only', role: 'status' }, reason) : null,
    h('fieldset', { class: 'job-edit-fields', key: job.id, disabled: locked },
      h('div', { hidden: step !== 'stock', 'data-job-panel': 'stock' },
        stockSection(state),
      ),
      h('div', { hidden: step !== 'zero', 'data-job-panel': 'zero' }, h(PlacePanel, { job, edit, advanced, travel, tooHigh, again, ask }))));
}
