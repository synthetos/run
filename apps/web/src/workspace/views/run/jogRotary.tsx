import { h, type ComponentChild } from 'preact';
import type { MotionAxis } from '../../../machine-worker/rpc.ts';
import { ContextHelp } from '../../../shell/ContextHelp.tsx';
import { boardTab, viewRequest } from '../../boardNavigation.ts';
import { librarySection } from '../../jobWorkflow.ts';
import type { LiveView } from '../../model.ts';
import { jogBlocked } from '../../toolChangeControls.ts';
import { A_SPEED, hasRotaryRow, rotaryOff, STEPS_A, type RotaryOff } from '../../rotaryJog.ts';
import { subTabChoice } from '../board/subTabs.tsx';
import type { Hooks } from './motionHooks.tsx';

type Axes = Readonly<Partial<Record<MotionAxis, 1 | -1>>>;
type JogButton = (label: string, text: string, axes: Axes, cls: string) => ComponentChild;

/** The A row of the jog pad: its own steps in degrees, chosen apart from those of X, Y and Z, and no Hold. */
export function rotaryJog(hk: Hooks, view: LiveView | null) {
  const [index, setIndex] = hk.state(1);
  const off = rotaryOff(view);
  const steps = (enabled: boolean, jogButton: JogButton): ComponentChild => h(
    'div',
    { class: 'jog-a', role: 'group', 'aria-label': 'A axis' },
    jogButton('A−', 'A−', { a: -1 }, 'j'),
    h('div', { class: 'seg', role: 'group', 'aria-label': 'A step size' }, STEPS_A.map((v, i) => h('button', {
      type: 'button', key: v, class: index === i ? 'selected' : undefined, 'aria-pressed': index === i ? 'true' : 'false', 'data-machine-control': 'jog',
      ...(enabled ? { onClick: () => setIndex(i) } : { disabled: true }),
    }, `${v}°`))),
    jogButton('A+', 'A+', { a: 1 }, 'j'),
  );
  return {
    /** The step of a press: a jog of A never takes the one of X, Y and Z. */
    step: (axes: Axes, others: number | null): number | null => (axes.a === undefined ? others : (STEPS_A[index] as number)),
    /** Why a jog of `axes` is not offered now, or null. */
    blocked: (axes: Axes): string | null => (axes.a === undefined ? jogBlocked(view?.message?.snapshot, axes) : off?.reason ?? null),
    tip: (axes: Axes): string | null => (axes.a === undefined ? null : A_SPEED),
    row: (enabled: boolean, jogButton: JogButton): ComponentChild => {
      if (!hasRotaryRow()) return null;
      return off === null ? steps(enabled, jogButton) : offRow(off);
    },
  };
}

/** Where A is put right: its card on Board, Axes, or My machines in the Library. */
export function openRotaryFix(where: 'board' | 'library'): void {
  if (where === 'board') {
    subTabChoice.axes.value = 'a';
    boardTab.value = 'axes';
  } else librarySection.value = 'machines';
  viewRequest.value = where;
}

/**
 * A that cannot turn: one box in place of its buttons. On a computer the words open the reason and the way out stands
 * beside them; on a phone both are in the sheet behind "?".
 */
function offRow({ words, reason, sheet, fix }: RotaryOff): ComponentChild {
  const way = (cls: string): ComponentChild => fix === undefined ? null
    : h('button', { type: 'button', class: cls, 'data-action': 'a-off-fix', onClick: () => openRotaryFix(fix) }, fix === 'board' ? 'Set up A' : 'Choose machine');
  return h(
    'div',
    { class: 'jog-a off', role: 'group', 'aria-label': 'A axis' },
    h('span', { class: 'axis' }, 'A'),
    h('span', { class: 'a-off-wide' }, h(ContextHelp, { id: 'a-off-help', label: `${words}: why A is off`, trigger: words }, reason), way('link')),
    h('span', { class: 'a-off-phone' }, words, h(ContextHelp, { id: 'a-off-sheet', label: 'Why A is off' }, h('strong', null, sheet.title), h('span', null, sheet.text), way('primary'))),
  );
}
