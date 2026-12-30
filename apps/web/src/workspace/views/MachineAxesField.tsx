import { h, type ComponentChild } from 'preact';
import { axisOptions, profileAxes, PROFILE_AXIS_RULES, type TinyGDialectId } from '@synthetos/schema';
import { machineStore, selectedMachine, updateMachine, type MachineProfile, type AxisProfile } from '../library.ts';
import { jobActive } from './JobStatusCard.ts';
import { connected, snapshotOf, type WorkspaceModel } from '../model.ts';

type Choice = ReturnType<typeof axisOptions>[number];
type Model = WorkspaceModel | null;

export function axisSelection(machine: MachineProfile, name: string, tuning: AxisProfile | null, boardId = machine.boardId): Partial<MachineProfile> {
  const axes = { ...machine.axes };
  const inactiveAxes = { ...machine.inactiveAxes };
  if (tuning) {
    const saved = inactiveAxes[name];
    axes[name] = saved && boardId && saved.boardId === boardId ? saved.tuning : tuning;
    delete inactiveAxes[name];
  } else if (axes[name]) {
    inactiveAxes[name] = { boardId: machine.boardId ?? null, tuning: axes[name] };
    delete axes[name];
  }
  return { axes, inactiveAxes };
}

function tuningOf(choice: Choice, settings: Readonly<Record<string, unknown>>): AxisProfile {
  const n = choice.name;
  const m = choice.motors[0];
  const keys: Partial<Record<keyof AxisProfile, string>> = {
    stepAngle: m + 'sa', microsteps: m + 'mi', travelPerRev: m + 'tr',
    maxVelocity: n + 'vm', maxFeed: n + 'fr', jerk: n + 'jm',
    ...(choice.homing ? {
      homingSearch: n + 'sv', homingLatch: n + 'lv', latchBackoff: n + 'lb',
      zeroBackoff: n + 'zb', minSwitch: n + 'sn', maxSwitch: n + 'sx',
    } : {}),
  };
  const tuning: Record<string, number> = {};
  for (const [field, key] of Object.entries(keys)) {
    const value = settings[key];
    if (typeof value === 'number' && Number.isFinite(value)) tuning[field] = value;
  }
  return tuning;
}

function busy(model: WorkspaceModel | null): boolean {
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
  return { id, epoch: s.epoch, owner, settings, data, dialect: dialectId as TinyGDialectId, choices: axisOptions(data, settings) };
}

function current(model: Model, machine: MachineProfile, shown: ReturnType<typeof boardFor>) {
  if (!shown || selectedMachine.value !== machine || busy(model)) return null;
  const now = boardFor(model);
  if (!now || now.id !== shown.id || now.epoch !== shown.epoch || now.dialect !== shown.dialect ||
      (now.owner && now.owner.id !== machine.id)) return null;
  return now;
}

function add(model: Model, machine: MachineProfile, shown: ReturnType<typeof boardFor>, choice: Choice): void {
  const now = current(model, machine, shown);
  const fresh = now?.choices.find(c => c.name === choice.name);
  if (!now || !fresh?.available || fresh.mode !== choice.mode || fresh.motors.join() !== choice.motors.join()) return;
  updateMachine(machine.id, {
    ...axisSelection(machine, choice.name, tuningOf(fresh, now.settings), now.id),
    boardId: now.id, axisDialect: now.dialect,
  });
}

function selection(machine: MachineProfile, model: Model) {
  const board = boardFor(model);
  const locked = busy(model);
  const data: Pick<import('@synthetos/schema').ProfileAxes, 'required' | 'controllable'> =
    board?.data ?? PROFILE_AXIS_RULES[machine.axisDialect ?? 'tinyg-en'] ?? PROFILE_AXIS_RULES['tinyg-en'];
  const extra = data.controllable.filter(n => !data.required.includes(n) && machine.axes?.[n]);
  const choices = board?.choices.filter(c => !machine.axes?.[c.name]) ?? [];
  const other = board?.owner && board.owner.id !== machine.id ? board.owner : null;
  const rebind = board && extra.length && machine.boardId !== board.id;
  return { board, locked, data, extra, choices, other, rebind };
}

export function MachineAxesField({ machine, model }: { readonly machine: MachineProfile; readonly model: Model }): ComponentChild {
  const { board, locked, data, extra, choices, other, rebind } = selection(machine, model);
  const bindable = (options: readonly Choice[]) => extra.every(n => options.some(c => c.name === n && c.available));
  function bind(): void {
    const now = current(model, machine, board);
    if (now && bindable(now.choices)) updateMachine(machine.id, { boardId: now.id, axisDialect: now.dialect });
  }
  function remove(name: string): void {
    if (selectedMachine.value === machine && !busy(model) && extra.includes(name)) updateMachine(machine.id, axisSelection(machine, name, null));
  }
  return h('div', { class: 'wide-field machine-axes' },
    h('span', { class: 'kicker' }, 'Machine axes'),
    h('div', { class: 'axis-list' }, data.required.map(n => h('span', { key: n }, n.toUpperCase())),
      extra.map(n => h('span', { key: n }, n.toUpperCase(), ' ',
        h('button', { type: 'button', class: 'small', disabled: locked, 'aria-label': 'Remove ' + n.toUpperCase(), onClick: () => remove(n) }, 'Remove')))),
    !!rebind && extra.map(n => h('p', { key: n, role: 'status' }, n.toUpperCase() + ' is set up for a different board.')),
    !!rebind && board && h('button', { type: 'button', class: 'small', onClick: bind, disabled: locked || !!other || !bindable(board.choices) }, 'Use this board'),
    other && h('p', { role: 'status' }, 'This board is ', h('strong', null, other.name), '.'),
    board && !choices.length ? null : (!board || locked || other || rebind)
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
