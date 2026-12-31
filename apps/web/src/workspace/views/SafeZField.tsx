/**
 * Library → Machines, editing a machine: the lift after Stop job. It shows only for a board that may lift, or, while
 * no board is connected, for a machine this choice was made for before.
 */
import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import type { LiftChoice, LiftView } from '../../machine-worker/liftMessage.ts';
import type { MachineProfile } from '../library.ts';
import { connected, snapshotOf, type LiveView } from '../model.ts';
import { chooseSafeZ, hasSafeZChoice, machineFits, safeZChanges, safeZChoice } from '../safeZChoice.ts';
import { SAFE_Z_TEXT } from '../safeZText.ts';
import { numberInput } from './numberField.ts';

interface Shown {
  readonly board: string;
  /** Null: no board is connected. */
  readonly lift: LiftView | null;
}

function shownFor(machine: MachineProfile, view: LiveView | null): Shown | null {
  if (view !== null && connected(view)) {
    const s = snapshotOf(view);
    const board = s?.identity?.id;
    return s?.lift !== undefined && board && machineFits(machine, board) ? { board, lift: s.lift } : null;
  }
  const board = machine.boardId;
  return board !== undefined && hasSafeZChoice(machine.id, board) ? { board, lift: null } : null;
}

const isOutside = (z: number, range: LiftView['range']): boolean => range !== null && (z < range.min || z > range.max);

function note(choice: LiftChoice, { lift }: Shown, refused: boolean): string | null {
  if (lift === null) return SAFE_Z_TEXT.offline;
  if (lift.homesAtTop === false) return SAFE_Z_TEXT.unavailable;
  if (choice === 'automatic') return SAFE_Z_TEXT.automaticDetail;
  if (choice === 'off') return null;
  return refused || isOutside(choice.z, lift.range) ? SAFE_Z_TEXT.outside : null;
}

export function SafeZField({ machine, view }: { readonly machine: MachineProfile; readonly view: LiveView | null }): ComponentChild {
  void safeZChanges.value;
  const [refused, setRefused] = useState(false);
  const shown = shownFor(machine, view);
  if (shown === null) return null;
  const { board } = shown;
  const range = shown.lift?.range ?? null;
  // By its own settings this machine cannot home Z at its top: it has no Automatic, and no new height to choose.
  const never = shown.lift?.homesAtTop === false;
  const chosen = safeZChoice(machine.id, board);
  const choice = never && chosen === 'automatic' ? 'off' : chosen;
  const choose = (next: LiftChoice): void => {
    setRefused(false);
    chooseSafeZ(machine.id, board, next);
  };
  const pick = (value: string): void => {
    if (value === 'automatic' || value === 'off') choose(value);
    else if (range !== null) choose({ z: range.max });
  };
  const custom = typeof choice === 'object';
  const said = note(choice, shown, refused);
  return h('div', { class: 'safe-z-field', 'data-machine-field': 'safe-z' },
    h('label', { class: 'field' },
      h('span', null, SAFE_Z_TEXT.setting),
      h('span', { class: 'select-wrap' },
        h('select', { value: custom ? 'custom' : choice, disabled: never && !custom, onChange: (e: Event) => pick((e.currentTarget as HTMLSelectElement).value) },
          h('option', { value: 'automatic', disabled: never }, SAFE_Z_TEXT.automatic),
          h('option', { value: 'custom', disabled: !custom && range === null }, SAFE_Z_TEXT.custom),
          h('option', { value: 'off' }, SAFE_Z_TEXT.off)))),
    !custom ? null : h('label', { class: 'field' },
      h('span', null, SAFE_Z_TEXT.height),
      h('span', { class: 'unit-input' },
        h('input', numberInput({ value: choice.z, ...(range ?? {}), save: (z) => choose({ z }), refused: () => setRefused(true), unchanged: () => setRefused(false) })),
        h('i', null, 'mm'))),
    h('div', { class: 'wide-field' },
      said === null ? null : h('p', { class: 'fine', role: 'status' }, said),
      never ? null : h('p', { class: 'fine' }, SAFE_Z_TEXT.explanation)));
}
