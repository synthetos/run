import { h, type ComponentChild } from 'preact';
import type { MotionAxis } from '../../../machine-worker/rpc.ts';
import type { LiveView } from '../../model.ts';
import { jogBlocked } from '../../toolChangeControls.ts';
import { A_SPEED, hasRotaryRow, rotaryOff, STEPS_A } from '../../rotaryJog.ts';
import type { Hooks } from './motionHooks.tsx';

type Axes = Readonly<Partial<Record<MotionAxis, 1 | -1>>>;
type JogButton = (label: string, text: string, axes: Axes, cls: string) => ComponentChild;

/** The A row of the jog pad: its own steps in degrees, chosen apart from those of X, Y and Z, and no Hold. */
export function rotaryJog(hk: Hooks, view: LiveView | null) {
  const [index, setIndex] = hk.state(1);
  const off = rotaryOff(view);
  return {
    /** The step of a press: a jog of A never takes the one of X, Y and Z. */
    step: (axes: Axes, others: number | null): number | null => (axes.a === undefined ? others : (STEPS_A[index] as number)),
    /** Why a jog of `axes` is not offered now, or null. */
    blocked: (axes: Axes): string | null => (axes.a === undefined ? jogBlocked(view?.message?.snapshot, axes) : off),
    tip: (axes: Axes): string | null => (axes.a === undefined ? null : A_SPEED),
    row: (enabled: boolean, jogButton: JogButton): ComponentChild => !hasRotaryRow() ? null : h(
      'div',
      { class: 'jog-a', role: 'group', 'aria-label': 'A axis' },
      jogButton('A−', 'A−', { a: -1 }, 'j'),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'A step size' }, STEPS_A.map((v, i) => h('button', {
        type: 'button', key: v, class: index === i ? 'selected' : undefined, 'aria-pressed': index === i ? 'true' : 'false', 'data-machine-control': 'jog',
        ...(off === null ? {} : { title: off }),
        ...(enabled && off === null ? { onClick: () => setIndex(i) } : { disabled: true }),
      }, `${v}°`))),
      jogButton('A+', 'A+', { a: 1 }, 'j'),
    ),
  };
}
