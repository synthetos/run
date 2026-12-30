import { h, type ComponentChild } from 'preact';
import { machineStore, selectedMachine, updateMachine, type MachineProfile } from '../library.ts';
import { jobActive } from './JobStatusCard.ts';
import { connected, snapshotOf, type WorkspaceModel } from '../model.ts';

export function axisSelection(machine: MachineProfile, enabled: boolean): Partial<MachineProfile> {
  const { a, ...linear } = machine.axes ?? {};
  if (enabled) return { axes: { ...linear, a: a ?? machine.disabledA ?? {} }, disabledA: undefined };
  return { axes: linear, disabledA: a ?? machine.disabledA };
}

function busy(model: WorkspaceModel | null): boolean {
  if (!model) return false;
  const s = snapshotOf(model.live.value);
  if (model.jobStarting.value || s?.motion || (s?.job && jobActive(s.job))) return true;
  if (!s) return false;
  if (s.probeZ && !['closed', 'result'].includes(s.probeZ.step)) return true;
  return ['HOMING', 'JOGGING', 'ARMED', 'PREAMBLE', 'RUNNING', 'HOLD_REQUESTED', 'HELD',
    'BARRIER_DRAINING', 'PROGRAM_PAUSED', 'END_HOLDBACK', 'STOPPING_JOB'].includes(s.base);
}

function boardChoice(model: WorkspaceModel | null, machine: MachineProfile) {
  if (!machine.axes?.a) return null;
  const view = model?.live.value;
  const s = view && connected(view) ? snapshotOf(view) : null;
  const id = s?.identity?.id;
  if (!s || !id?.trim() || machine.boardId === id || s.overlays.includes('LOST') || s.overlays.includes('STALE')) return null;
  const owner = machineStore.value.value.find(m => m.boardId === id);
  return { id, epoch: s.epoch, owner };
}

function guidance(machine: MachineProfile, choice: ReturnType<typeof boardChoice>): string | null {
  if (!machine.axes?.a) return null;
  if (choice) return machine.boardId === undefined ? 'A works only with the board you choose here.' : 'A is set up for a different board.';
  return machine.boardId === undefined ? 'Connect your board to finish setting up A.' : null;
}

export function MachineAxesField({ machine, model }: { readonly machine: MachineProfile; readonly model: WorkspaceModel | null }): ComponentChild {
  const choice = boardChoice(model, machine);
  const locked = busy(model);
  const line = guidance(machine, choice);
  function bind(): void {
    if (!choice || selectedMachine.value !== machine || busy(model)) return;
    const current = boardChoice(model, machine);
    if (current?.epoch === choice.epoch && current.id === choice.id && !current.owner) {
      updateMachine(machine.id, { boardId: current.id });
    }
  }
  function toggle(e: Event): void {
    if (selectedMachine.value === machine && !busy(model)) updateMachine(machine.id, axisSelection(machine, (e.currentTarget as HTMLInputElement).checked));
  }
  return h('div', { class: 'wide-field machine-axes' },
    h('span', { class: 'kicker' }, 'Machine axes'),
    h('label', null, h('input', { type: 'checkbox', disabled: locked, checked: !!machine.axes?.a, onChange: toggle, 'aria-describedby': 'axes-help' }), 'This machine has an A axis'),
    h('p', { id: 'axes-help' }, 'X, Y and Z are included. Select A only if your machine has a rotary axis.'),
    line && h('p', { role: 'status' }, line),
    choice && h('button', { type: 'button', class: 'small', onClick: bind, disabled: locked || !!choice.owner }, 'Use this board'),
    choice?.owner && h('p', { role: 'status' }, 'This board is ', h('strong', null, choice.owner.name), '.'),
  );
}
