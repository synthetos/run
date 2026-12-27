import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { uiLevel } from '../jobWorkflow.ts';
import { selectedMachine, updateMachine, type MachineProfile } from '../library.ts';
import { CATALOGUE, machineDrawing } from '../machineDrawings.ts';
import { connected, type LiveView, type WorkspaceModel } from '../model.ts';
import { boardLabel } from '../status.ts';
import { BedSection } from './BedSection.ts';
import { MachineCoolantField } from './MachineCoolantField.ts';

export function MachineArt({ id, label }: { readonly id: string; readonly label?: string }): ComponentChild {
  const d = machineDrawing(id);
  return h('svg',
    { class: 'machine-drawing', viewBox: d.viewBox, ...(label === undefined ? { 'aria-hidden': 'true' } : { role: 'img', 'aria-label': label }) },
    d.paths.map((p, i) => h('path', { d: p.d, class: p.cls, key: String(i) })),
  );
}

function emptyMachine(isOn: boolean): ComponentChild {
  return h(
    'div',
    { class: 'my-machine empty' },
    h(MachineArt, { id: 'custom' }),
    h('div', { class: 'grow' }, h('span', { class: 'kicker' }, 'Your machine'), h('h2', null, 'No machine yet'), h('p', null, 'Open “Start from a machine” to create a profile.')),
    h('span', { class: isOn ? 'pill connected' : undefined }, isOn ? 'Board connected' : null),
    h('span', null),
  );
}

function machineSummary(mine: MachineProfile, view: LiveView | null, isOn: boolean): ComponentChild {
  return [h('h2', { key: 'n' }, mine.name), h('p', { key: 'p' }, `${CATALOGUE.find((t) => t.id === mine.templateId)?.name ?? 'Custom'} · ${mine.drive === 'any' ? 'any drive' : `${mine.drive} drive`} · ${mine.travel.x} × ${mine.travel.y} × ${mine.travel.z} mm travel · ${mine.spindle}${uiLevel.value.value === 'advanced' ? ` · revision ${mine.revision ?? 1}` : ''}`), isOn && view !== null ? h('p', { key: 'b', class: 'fine' }, `Connected: ${boardLabel(view)}`) : null];
}

/**
 * The machine's bed (FLOW_ANALYSIS §4 step 3): its revision, where its dimensions came from, and the fields.
 * A change is saved as the next bed revision; jobs keep the revision they were planned on until asked.
 */
export function MyMachine({ model, onView }: { readonly model: WorkspaceModel | null; readonly onView: (v: string) => void }): ComponentChild {
  const mine = selectedMachine.value;
  const view = model?.live.value ?? null;
  const isOn = view !== null && connected(view);
  const [editing, setEditing] = useState(false);
  if (mine === null) return emptyMachine(isOn);
  const update = (patch: Partial<MachineProfile>): void => {
    updateMachine(mine.id, patch);
  };
  const num = (v: string, fallback: number): number => {
    const n = Number.parseFloat(v);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return h(
    'div',
    { class: 'my-machine', 'data-machine': mine.id },
    h(MachineArt, { id: mine.templateId }),
    h(
      'div',
      { class: 'grow' },
      h('span', { class: 'kicker' }, 'Your machine'),
      editing
        ? h(
            'div',
            { class: 'field-grid machine-edit' },
            h('label', { class: 'field wide-field' }, h('span', null, 'Name'), h('span', { class: 'unit-input' }, h('input', { value: mine.name, maxLength: 60, onChange: (e: Event) => update({ name: (e.currentTarget as HTMLInputElement).value.slice(0, 60) || mine.name }) }))),
            ...(['x', 'y', 'z'] as const).map((a) => h('label', { class: 'field', key: a }, h('span', null, `Travel ${a.toUpperCase()}`), h('span', { class: 'unit-input' }, h('input', { type: 'number', min: 1, value: mine.travel[a], onChange: (e: Event) => update({ travel: { ...mine.travel, [a]: num((e.currentTarget as HTMLInputElement).value, mine.travel[a]) } }) }), h('i', null, 'mm')))),
            h('label', { class: 'field' }, h('span', null, 'Spindle'), h('span', { class: 'unit-input' }, h('input', { value: mine.spindle, maxLength: 40, onChange: (e: Event) => update({ spindle: (e.currentTarget as HTMLInputElement).value.slice(0, 40) }) }))),
            h(MachineCoolantField, { machine: mine, update }),
          )
        : machineSummary(mine, view, isOn),
    ),
    h('span', { class: isOn ? 'pill connected' : undefined }, isOn ? 'Connected' : null),
    h('div', { class: 'card-actions' }, h('button', { type: 'button', class: 'small', onClick: () => setEditing(!editing) }, editing ? 'Done' : 'Edit'), h('button', { type: 'button', class: 'small', onClick: () => onView('board') }, 'Open board')),
    h(BedSection, { machine: mine }),
  );
}
