import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { uiLevel } from '../jobWorkflow.ts';
import { selectedMachine, updateMachine, type MachineProfile } from '../library.ts';
import { CATALOGUE, machineDrawing } from '../machineDrawings.ts';
import { connected, snapshotOf, type LiveView, type WorkspaceModel } from '../model.ts';
import { boardLabel } from '../status.ts';
import { BedSection } from './BedSection.tsx';
import { MachineActions } from './MachineActions.tsx';
import { MachineAxesField } from './MachineAxesField.tsx';
import { MachineCoolantField } from './MachineCoolantField.tsx';
import { SafeZField } from './SafeZField.tsx';
import { numberInput } from './numberField.ts';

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
    h('div', { class: 'grow' }, h('span', { class: 'kicker' }, 'Your machine'), h('h2', null, 'No machine yet'), h('p', null, 'Choose Start from a machine.')),
    h('span', { class: isOn ? 'pill connected' : undefined }, isOn ? 'Board connected' : null),
    h('span', null),
  );
}

function isKnownUnit(unit: number | null | undefined): unit is 0 | 1 {
  return unit === 1 || unit === 0;
}

function boardTravel(settings: LiveView['readout']['settings'], scale: number): number[] | null {
  const board: number[] = [];
  for (const a of ['x', 'y', 'z']) {
    const lo = settings[`${a}tn`];
    const hi = settings[`${a}tm`];
    // As in travelCheck.travelLimits, a disabled side or equal bounds give no comparable extent.
    if (settings[`${a}am`] !== 1 || typeof lo !== 'number' || typeof hi !== 'number'
        || !Number.isFinite(lo) || !Number.isFinite(hi) || lo <= -1000000 || hi - lo < 0.00001) return null;
    board.push(Number(((hi - lo) * scale).toPrecision(12)));
  }
  return board;
}

/** Compare reported extents only. Neither set of settings is changed here. */
function travelComparison(mine: MachineProfile, view: LiveView | null): string | null {
  if (view === null || !connected(view)) return null;
  const s = snapshotOf(view);
  if (!s || s.overlays.length || (mine.boardId !== undefined && mine.boardId !== s.identity?.id)) return null;
  const { phase, settings, settingsUnit } = view.readout;
  if (['idle', 'reading', 'incomplete'].includes(phase.kind)) return null;
  if (view.apply.kind === 'writing' || !isKnownUnit(settingsUnit)) return null;
  const scale = settingsUnit === 0 ? 25.4 : 1;
  const profile = [mine.travel.x, mine.travel.y, mine.travel.z];
  const board = boardTravel(settings, scale);
  if (board === null) return null;
  // Each of the two inch reports can be rounded to half a thousandth.
  if (profile.every((v, i) => Math.abs(v - board[i]!) <= (settingsUnit === 0 ? 0.0254 : 0.00001))) return null;
  return `Profile travel ${profile.join(' × ')} mm. Board travel ${board.join(' × ')} mm. Run checks the board’s limits.`;
}

function machineSummary(mine: MachineProfile, view: LiveView | null, isOn: boolean): ComponentChild {
  const comparison = travelComparison(mine, view);
  return [h('h2', { key: 'n' }, mine.name), h('p', { key: 'p' }, `${CATALOGUE.find((t) => t.id === mine.templateId)?.name ?? 'Custom'} · ${mine.drive === 'any' ? 'any drive' : `${mine.drive} drive`} · ${mine.travel.x} × ${mine.travel.y} × ${mine.travel.z} mm travel · ${mine.spindle}${uiLevel.value.value === 'advanced' ? ` · revision ${mine.revision ?? 1}` : ''}`), isOn && view !== null ? h('p', { key: 'b', class: 'fine' }, `Connected: ${boardLabel(view)}`) : null,
    isOn ? h('p', { key: 'travel', class: 'fine travel-comparison' }, comparison) : null];
}

/**
 * The machine's bed (FLOW_ANALYSIS §4 step 3): its revision, where its dimensions came from, and the fields.
 * A change is saved as the next bed revision; jobs keep the revision they were planned on until asked.
 */
export function MyMachine({ model, onView }: { readonly model: WorkspaceModel | null; readonly onView: (v: string) => void }): ComponentChild {
  const mine = selectedMachine.value;
  const view = model?.live.value ?? null;
  const isOn = view !== null && connected(view);
  const [travelError, setTravelError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  if (mine === null) return emptyMachine(isOn);
  const update = (patch: Partial<MachineProfile>): void => {
    updateMachine(mine.id, patch);
  };
  const travel = (axis: 'x' | 'y' | 'z') => numberInput({
    value: mine.travel[axis],
    min: Number.MIN_VALUE,
    refused: () => setTravelError(mine.id),
    unchanged: () => setTravelError(null),
    save: (n) => {
      setTravelError(null);
      update({ travel: { ...mine.travel, [axis]: n } });
    },
  });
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
            ...(['x', 'y', 'z'] as const).map((a) => h('label', { class: 'field', key: a }, h('span', null, `Travel ${a.toUpperCase()}`), h('span', { class: 'unit-input' }, h('input', travel(a)), h('i', null, 'mm')))),
            h('label', { class: 'field' }, h('span', null, 'Spindle'), h('span', { class: 'unit-input' }, h('input', { value: mine.spindle, maxLength: 40, onChange: (e: Event) => update({ spindle: (e.currentTarget as HTMLInputElement).value.slice(0, 40) }) }))),
            travelError === mine.id ? h('span', { class: 'wide-field fine', role: 'status' }, 'Enter a valid positive number.') : null,
            h(MachineCoolantField, { machine: mine, update }),
            h(SafeZField, { key: `safe-z-${mine.id}`, machine: mine, view }),
            h(MachineAxesField, { machine: mine, model }),
            h(MachineActions, { key: mine.id, machine: mine, model }),
          )
        : machineSummary(mine, view, isOn),
    ),
    h('span', { class: isOn ? 'pill connected' : undefined }, isOn ? 'Connected' : null),
    h('div', { class: 'card-actions' }, h('button', { type: 'button', class: 'small', onClick: () => { setTravelError(null); setEditing(!editing); } }, editing ? 'Done' : 'Edit'), h('button', { type: 'button', class: 'small', onClick: () => onView('board') }, 'Open board')),
    h(BedSection, { machine: mine }),
  );
}
