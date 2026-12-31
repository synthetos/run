import { h, type ComponentChild } from 'preact';
import { axisOptions, profileAxes, type ProfileAxes } from '@synthetos/schema';
import { storedAxes } from '@synthetos/library';
import { machineStore, selectedMachine, updateMachine, type MachineProfile, type AxisProfile } from '../library.ts';
import { firstTravel } from './profileTravel.ts';
import { jobActive } from './JobStatusCard.ts';
import { connected, snapshotOf, type WorkspaceModel } from '../model.ts';

type Choice = ReturnType<typeof axisOptions>[number];
type Model = WorkspaceModel | null;

export function axisSelection(machine: MachineProfile, name: string, tuning: AxisProfile | null): Partial<MachineProfile> {
  const axes: Partial<Record<string, AxisProfile>> = { ...machine.axes };
  if (tuning) axes[name] = tuning;
  else delete axes[name];
  return { axes };
}

function tuningOf(choice: Choice, settings: Readonly<Record<string, unknown>>, tokens: ProfileAxes['tokens']): AxisProfile {
  const tuning: Record<string, number> = {};
  const motor = choice.motors[0];
  const agree = choice.motors.every(m => Object.values(tokens.motor).every(k => settings[m + k] === settings[motor + k]));
  function copy(prefix: string, suffixes: Readonly<Record<string, string>>) {
    for (const [field, key] of Object.entries(suffixes)) {
      const value = settings[prefix + key];
      if (typeof value === 'number' && Number.isFinite(value)) tuning[field] = value;
    }
  }
  if (motor && agree) copy(motor, tokens.motor);
  copy(choice.name, tokens.axis);
  if (choice.homing) copy(choice.name, tokens.home);
  return tuning;
}

export function machineBusy(model: WorkspaceModel | null): boolean {
  if (!model) return false;
  const s = snapshotOf(model.live.value);
  if (model.live.value?.apply.kind === 'writing') return true;
  if (model.jobStarting.value || s?.motion || (s?.job && jobActive(s.job))) return true;
  if (!s) return false;
  if (s.probeZ && !['closed', 'result'].includes(s.probeZ.step)) return true;
  return ['HOMING', 'JOGGING', 'ARMED', 'PREAMBLE', 'RUNNING', 'HOLD_REQUESTED', 'HELD',
    'BARRIER_DRAINING', 'PROGRAM_PAUSED', 'END_HOLDBACK', 'STOPPING_JOB'].includes(s.base);
}

function boardFor(model: Model) {
  const view = model?.live.value;
  if (!view || !connected(view)) return null;
  const s = snapshotOf(view);
  if (!s?.identity || !s.classification) return null;
  const id = s.identity.id;
  const { dialectId, phase, settings } = view.readout;
  if (!id?.trim() || !dialectId || dialectId !== s.classification.dialectId ||
      !['match','recorded','drift'].includes(phase.kind) || s.overlays.some(o => o === 'LOST' || o === 'STALE')) return null;
  const data = profileAxes(dialectId, s.identity.fb);
  if (!data) return null;
  const owner = machineStore.value.value.find(m => m.boardId === id);
  return { id, epoch: s.epoch, owner, settings, data, dialect: dialectId, choices: axisOptions(data, settings) };
}

function current(model: Model, machine: MachineProfile, shown: ReturnType<typeof boardFor>) {
  if (!shown || selectedMachine.value !== machine || machineBusy(model)) return null;
  const now = boardFor(model);
  if (!now || now.id !== shown.id || now.epoch !== shown.epoch || now.dialect !== shown.dialect ||
      (now.owner && now.owner.id !== machine.id)) return null;
  return now;
}

function add(model: Model, machine: MachineProfile, shown: ReturnType<typeof boardFor>, choice: Choice): void {
  const now = current(model, machine, shown);
  const fresh = now?.choices.find(c => c.name === choice.name);
  if (!now || (machine.boardId && machine.boardId !== now.id) || !fresh?.available || fresh.mode !== choice.mode || fresh.motors.join() !== choice.motors.join()) return;
  updateMachine(machine.id, {
    ...axisSelection(machine, choice.name, tuningOf(fresh, now.settings, now.data.tokens)),
    boardId: now.id,
  });
}

function selection(machine: MachineProfile, model: Model) {
  const board = boardFor(model);
  const locked = machineBusy(model);
  const data: Pick<ProfileAxes, 'required' | 'controllable'> = board?.data ?? storedAxes;
  const axes: Readonly<Partial<Record<string, AxisProfile>>> = machine.axes ?? {};
  const extra = data.controllable.filter(n => !data.required.includes(n) && axes[n]);
  const choices = board?.choices.filter(c => !axes[c.name]) ?? [];
  const other = board?.owner && board.owner.id !== machine.id ? board.owner : null;
  const rebind = board && machine.boardId !== board.id;
  const requireBind = rebind && (extra.length > 0 || !!machine.boardId);
  return { board, locked, data, extra, choices, other, rebind, requireBind };
}

function bindingReason(extra: readonly string[], boardId?: string): ComponentChild {
  if (!extra.length && !boardId) return null;
  if (!extra.length) return h('p', { role: 'status' }, 'This machine was set up with a different board.');
  const reason = boardId ? ' is set up for a different board.' : ' works only with the board you choose here.';
  return extra.map(n => h('p', { key: n, role: 'status' }, n.toUpperCase() + reason));
}

export function MachineAxesField({ machine, model }: { readonly machine: MachineProfile; readonly model: Model }): ComponentChild {
  const { board, locked, data, extra, choices, other, rebind, requireBind } = selection(machine, model);
  const bindable = (options: readonly Choice[]) => extra.every(n => options.some(c => c.name === n && c.available));
  function bind(): void {
    const now = current(model, machine, board);
    if (now && bindable(now.choices)) updateMachine(machine.id, { boardId: now.id, ...firstTravel(machine, model?.live.value) });
  }
  function remove(name: string): void {
    if (selectedMachine.value === machine && !machineBusy(model) && extra.includes(name)) updateMachine(machine.id, axisSelection(machine, name, null));
  }
  return h('div', { class: 'wide-field machine-axes' },
    h('span', { class: 'kicker' }, 'Machine axes'),
    h('div', { class: 'axis-list' }, data.required.map(n => h('span', { key: n }, n.toUpperCase())),
      extra.map(n => h('span', { key: n }, n.toUpperCase(), ' ',
        h('button', { type: 'button', class: 'small', disabled: locked, 'aria-label': 'Remove ' + n.toUpperCase(), onClick: () => remove(n) }, 'Remove')))),
    !!rebind && bindingReason(extra, machine.boardId),
    !!rebind && board && h('button', { type: 'button', class: 'small', onClick: bind, disabled: locked || !!other || !bindable(board.choices) }, 'Use this board'),
    other && h('p', { role: 'status' }, 'This board is ', h('strong', null, other.name), '.'),
    board && !choices.length ? null : (!board || locked || other || requireBind)
      ? h('button', { type: 'button', class: 'small', disabled: true }, 'Add axis')
      : h(AxisChoices, { key: board.id + board.epoch, choices, choose: choice => add(model, machine, board, choice) }),
    !board && h('p', null, 'Connect your board to add an axis.'),
  );
}

export function AxisChoices({ choices, choose }: { readonly choices: readonly Choice[]; readonly choose: (choice: Choice) => void }): ComponentChild {
  return h('details', null,
    h('summary', { role: 'button', class: 'small' }, 'Add axis'),
    choices.map(c => h('div', { key: c.name, 'data-axis-choice': c.name },
      h('strong', null, c.name.toUpperCase()),
      h('span', null, choiceText(c)),
      h('button', { type: 'button', class: 'small', 'aria-label': 'Add ' + c.name.toUpperCase(), disabled: !c.available, onClick: () => choose(c) }, 'Add'))));
}

function choiceText(choice: Choice): string {
  const motor = choice.motors.length ? 'Motor ' + choice.motors.join(', ') : 'No motor mapped';
  return choice.available || !choice.motors.length ? motor : motor + ' · ' + choice.mode;
}
