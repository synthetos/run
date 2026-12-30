import { stockWarning } from './placementCut.ts';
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
import { DrawingWorker, readOutline } from '../../gcode-worker/drawingClient.ts';
import { useContext, useState } from 'preact/hooks';
import { allMaterials, bedIsPlaceholder, bedOf, doNotMachine, machineStore, material, materialLabels, SAMPLE_HASH, sampleFixture, saveMachineBed, selectedMachineStore, type MachineBed } from '../library.ts';
import { Icon } from '../icons.ts';
import { OutlineError, MAX_OUTLINE_BYTES } from '../outline.ts';
import { activeJob, bedBehind, clampsAreIllustrative, illustrativeClamps, jobSaved, reviseJob, SEED_JOB, updateActiveJob, withMachine, withSetup, type Job } from '../jobModel.ts';
import { field, numberDraft } from './numberField.ts';
import { fixtureCorner, fixtureWithCorner, replaceFixtureKeepingCorner, stockCorner, stockWithCorner, stockWithPatch } from '../cornerPosition.ts';
import type { Fixture } from '@synthetos/library';
import { PlacePanel } from './PlacePanel.ts';
import { executionLock } from '../fileBridge.ts';
import { sha256Hex } from '../../projects/image.ts';
import { formatBytes } from '../../projects/limits.ts';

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

function useSetup() {
  const spawn = useContext(DrawingWorker);
  const job = activeJob.value ?? SEED_JOB;
  const [status, setStatus] = useState('');
  const [receipt, setReceipt] = useState<{ job: string; machine: string | undefined; text: string } | null>(null);
  const bedNote = receipt?.job === job.id && receipt.machine === job.machine?.id ? receipt.text : null;
  const setBedNote = (text: string | null) => setReceipt(text === null ? null : { job: job.id, machine: job.machine?.id, text });
  const edit = (change: (job: Job) => Job): void => {
    if (executionLock.value !== null || activeJob.value?.id !== job.id) return;
    updateActiveJob(change);
  };
  const setup = (patch: Partial<Job['setup']>): void => edit((j) => withSetup(j, patch));
  const setStock = (patch: Partial<Stock>): void => setup({ stock: stockWithPatch(job.setup.stock, patch) });
  const st = job.setup.stock;
  const fx = job.setup.fixture;
  const fits = fx === null || (st.shape === 'round' ? (st.diameter ?? st.width) : st.width) <= Math.max(...fx.outline.map((p) => p[0])) + 0.01;
  const machines = machineStore.value.value;
  const machine = job.machine === null ? null : (machines.find((m) => m.id === job.machine?.id) ?? null);
  const behind = bedBehind(job, machine);
  const advanced = uiLevel.value.value === 'advanced';
  const bed = job.setup.bed;
  const setBed = (patch: Partial<Pick<MachineBed, 'width' | 'depth' | 'thickness'>> & { readonly z?: number }): void => {
    setBedNote(null);
    const { z, ...dims } = patch;
    const at = new Date().toISOString();
    setup({ bed: { ...bed, ...dims, toMachine: z === undefined ? bed.toMachine : { ...bed.toMachine, z }, source: { kind: 'measured', note: 'Entered in Setup.', at } } });
  };
  return {
    spawn, job, edit, setup, advanced,
    machines, machine, behind, bed, setBed, bedNote, setBedNote,
    st, fx, fits, setStock, status, setStatus,
  };
}

type Setup = ReturnType<typeof useSetup>;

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

function StockDimension({ label, value, save, min = 0, step = 0.5 }: {
  label: string; value: number; save: (n: number) => void; min?: number; step?: number;
}): ComponentChild {
  const [error, setError] = useState(false);
  const change = (e: Event): void => {
    const input = e.currentTarget as HTMLInputElement;
    const n = Number(input.value);
    const valid = n > 0 && n >= min && n <= 10000;
    setError(!valid);
    if (valid) save(n);
    else input.value = String(value);
  };
  return h('label', { class: 'field' }, h('span', null, label),
    h('span', { class: 'unit-input' },
      h('input', { type: 'number', ...numberDraft(value), min, max: 10000, step, onChange: change, 'aria-invalid': error }),
      h('i', null, 'mm')),
    error ? h('small', { class: 'field-error', role: 'alert' }, 'Enter a valid positive number.') : null);
}

function stockSection(state: Setup): ComponentChild {
  const { job, fits, fx, st, setup, setStock } = state;
  const warning = stockWarning(job);
  return h(
    'section',
    { class: 'insp', 'data-setup-section': 'stock' },
    h('header', null, h('h2', null, h(ContextHelp, { trigger: 'Stock', id: 'stock-position-help', label: 'Stock help' }, 'Measure from the bed’s front-left corner to the stock’s front-left corner.')), h('span', { class: `tag${fits ? '' : ' warn'}` }, fx === null ? 'On the bed' : fits ? 'On fixture' : 'Wider than fixture')),
    h('p', { class: 'warn-text', 'data-setup': 'past-edge', role: 'status' }, warning),
    job.setup.stockOutline === null
      ? h(
          'div',
          { class: 'shape-picker', role: 'group', 'aria-label': 'Stock shape' },
          (['block', 'round', 'sheet'] as const).map((shape) => h('button', { type: 'button', key: shape, class: st.shape === shape ? 'selected' : undefined, 'aria-pressed': st.shape === shape ? 'true' : 'false', onClick: () => setStock({ shape }) }, shape === 'block' ? 'Block' : shape === 'round' ? 'Round' : 'Sheet')),
        )
      : h('div', { class: 'fixture-item', 'data-setup': 'stock-outline' }, h(FixtureThumb, { outline: job.setup.stockOutline.outline, holes: job.setup.stockOutline.holes }), h('div', null, h('strong', null, 'Outline from a drawing'), h('small', null, `${job.setup.stockOutline.source.file} · ${Math.round(st.width)} × ${Math.round(st.depth)} mm`), h('button', { type: 'button', class: 'small quiet-link', 'data-action': 'stock-outline-remove', onClick: () => setup({ stockOutline: null }) }, 'Use a plain shape instead'))),
    h('div', { class: 'field-grid' }, ...(st.shape === 'round'
      ? [h(StockDimension, { key: 'diameter', label: 'Diameter', value: st.diameter ?? st.width, save: (diameter) => setStock({ diameter }) })]
      : [h(StockDimension, { key: 'width', label: 'Width X', value: st.width, save: (width) => setStock({ width }) }),
         h(StockDimension, { key: 'depth', label: 'Depth Y', value: st.depth, save: (depth) => setStock({ depth }) })]),
      h(StockDimension, { key: 'thickness', label: 'Thickness', value: st.thickness, min: 0.1, step: 0.05, save: (thickness) => setStock({ thickness }) })),
    materialField(state),
    h('div', { class: 'field-grid corner-pair' }, field('Corner X', stockCorner(st).x, (x) => setup({ stock: stockWithCorner(st, { x }) }), { step: 1, min: -10000 }), field('Corner Y', stockCorner(st).y, (y) => setup({ stock: stockWithCorner(st, { y }) }), { step: 1, min: -10000 })),
  );
}

function uploadFixture(e: Event, { spawn, fx, setup, setStatus }: Setup): void {
  const input = e.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  if (file === undefined) return;
  if (file.size > MAX_OUTLINE_BYTES) {
    setStatus(`That file is too large to read here (${formatBytes(MAX_OUTLINE_BYTES)} at most).`);
    return;
  }
  void file.arrayBuffer().then(
    async (bytes) => {
      try {
        const parsed = await readOutline(spawn, file.name, file);
        const hash = await sha256Hex(bytes);
        const added: Fixture = {
          id: `fixture.${hash.slice(0, 16)}`,
          name: file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Fixture',
          source: { file: file.name.slice(0, 120), kind: /\.dxf$/i.test(file.name) ? 'dxf' : 'svg', hash },
          outline: parsed.outline.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000] as const),
          holes: parsed.holes.map(([x, y, r]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000, Math.round(r * 1000) / 1000] as const),
          height: fx?.height ?? 12,
          position: fx?.position ?? { x: 160, y: 120 },
          material: fx?.material ?? 'Not recorded',
        };
        setup({ fixture: replaceFixtureKeepingCorner(fx, added) });
        const skipped = Object.entries(parsed.skipped);
        setStatus(`Read ${file.name}: ${Math.round(parsed.width)} × ${Math.round(parsed.depth)} mm, ${parsed.holes.length} holes.${skipped.length === 0 ? '' : ` Not read: ${skipped.map(([k, n]) => `${n} ${k}`).join(', ')}.`}`);
      } catch (error) {
        setStatus(error instanceof OutlineError ? error.message : 'The file could not be read.');
      }
    },
    () => setStatus('The file could not be read.'),
  );
  input.value = '';
}

function fixtureSection(state: Setup): ComponentChild {
  const { job, st, fx, setup, status } = state;
  return h(
    'section',
    { class: 'insp', 'data-setup-section': 'fixture' },
    h('header', null, h('h2', null, h(ContextHelp, { trigger: 'Fixture', id: 'fixture-position-help', label: 'Fixture help' }, 'Measure from the bed’s front-left corner to the fixture’s front-left corner.')), h('span', { class: 'tag' }, fx === null ? 'None' : fx.source.hash === SAMPLE_HASH ? 'Sample' : fx.source.kind.toUpperCase())),
    fx === null
      ? h('p', { class: 'fine' }, 'The stock sits straight on the bed.')
      : [
          h('div', { class: 'fixture-item', key: 'item' }, h(FixtureThumb, { outline: fx.outline, holes: fx.holes }), h('div', null, h('strong', null, fx.name), h('small', null, `${fx.source.hash === SAMPLE_HASH ? 'built in' : fx.source.file} · ${Math.round(Math.max(...fx.outline.map((p) => p[0])))} × ${Math.round(Math.max(...fx.outline.map((p) => p[1])))} mm · ${fx.holes.length} holes`))),
          h('div', { class: 'field-grid fixture-dimensions', key: 'dims' },
            field('Height', fx.height, (height) => setup({ fixture: { ...fx, height } })),
            h('div', { class: 'field-grid corner-pair' }, field('Corner X', fixtureCorner(fx).x, (x) => setup({ fixture: fixtureWithCorner(fx, { x }) }), { step: 1, min: -10000 }), field('Corner Y', fixtureCorner(fx).y, (y) => setup({ fixture: fixtureWithCorner(fx, { y }) }), { step: 1, min: -10000 })),
          ),
        ],
    h(
      'label',
      { class: 'upload' },
      h('input', {
        type: 'file',
        accept: '.dxf,.svg,image/svg+xml',
        'data-action': 'fixture-file',
        onChange: (e: Event) => uploadFixture(e, state),
      }),
      Icon('upload', 22),
      h('span', null, h('strong', null, 'Add a fixture from DXF or SVG'), h('small', null, 'Set the height of the solid. For a project drawing, open Projects and choose Use in Job.')),
    ),
    status === '' ? null : h('p', { class: 'fine', 'aria-live': 'polite', 'data-setup': 'upload-status' }, status),
    h(
      'div',
      { class: 'switch-row' },
      h('span', null, 'Toe clamps on the stock edges (illustrative)'),
      h('button', { type: 'button', class: 'toggle', 'aria-pressed': job.setup.clamps.length > 0 ? 'true' : 'false', onClick: () => setup({ clamps: job.setup.clamps.length > 0 ? [] : illustrativeClamps(st) }) }, job.setup.clamps.length > 0 ? `${job.setup.clamps.length} clamps${clampsAreIllustrative(job.setup.clamps) ? '' : ' (placed)'}` : 'No clamps'),
    ),
    h('div', { class: 'switch-row' }, h('span', null, 'Fixture'), h('button', { type: 'button', class: 'small', onClick: () => { state.setStatus(''); setup({ fixture: fx === null ? sampleFixture() : null }); } }, fx === null ? 'Use the sample plate' : 'Remove the fixture')),
  );
}

/** Setup controls live beside the single Job scene; they never create another renderer. */
export function JobSetupPanel({ step, locked, onView, travel = null }: { readonly step: JobStep; readonly locked: boolean; readonly onView: (view: string) => void; readonly travel?: string | null }): ComponentChild {
  const state = useSetup();
  const { job, edit, advanced } = state;
  return h('div', { class: 'job-setup-panels' },
    locked ? h('p', { class: 'fine', role: 'status' }, 'Setup is locked while this job owns the machine.') : null,
    h('fieldset', { class: 'job-edit-fields', disabled: locked },
      h('div', { hidden: step !== 'machine', 'data-job-panel': 'machine' },
        h('h2', null, 'Machine & bed'),
        machinePicker(state),
        h('button', { type: 'button', class: 'small', 'data-action': 'job-library-machines', onClick: () => onView('machines') }, 'Choose or create a machine'),
        bedSection(state),
      ),
      h('div', { hidden: step !== 'stock', 'data-job-panel': 'stock' },
        h('h2', null, 'Stock & workholding'),
        stockSection(state),
        h('details', { class: 'job-fixture', open: true }, h('summary', null, 'Workholding'), fixtureSection(state)),
      ),
      h('div', { hidden: step !== 'place', 'data-job-panel': 'place' }, h(PlacePanel, { job, edit, advanced, travel }))));
}
