/**
 * The one question Start asks (owner, 2026-12-31). With a travel finding: the travel's words (C41 or C40), the
 * start's (C30) under them, and Start anyway starts the job. Without one: C30 alone.
 *
 * When the check at Start finds a travel the page had not asked about (a jog since the file was checked), the same
 * question is asked again with that finding. Everything confirmed before is taken back then, so the tick stands in
 * the dialog and Start anyway waits for it.
 */
import { h, type ComponentChild } from 'preact';
import { c30, c31, c32, c36 } from '@synthetos/safety';
import { cutZeroText } from '../cutZero.ts';
import { offsetsView } from '../motion.ts';
import { pressGuard } from '../pressGuard.ts';
import { ConfirmCard } from '../ui.ts';
import { fileSpeedRanges, speedList } from './boardSpeed.ts';
import { c30ZeroNumbers, c30ZeroWords } from './c30Zero.ts';
import { Details } from './ChoiceModal.ts';
import { tickText } from './runCopy.ts';
import type { PanelState as RunState } from './runPanelState.ts';
import { TravelModal } from './TravelModal.tsx';
import { selectSystemFirst, setWorkZeroFirst } from './zeroFirst.ts';

/** `start`: Start itself (startJob.ts), with the travel finding that was answered, or null. */
export type PanelState = RunState & { readonly start: (travel: string | null) => void };

function speedsText({ job, view }: PanelState): string {
  const speeds = job?.report?.speeds ?? [];
  // In plain words (C12): "16 000 rpm", not the G-code word "S16000".
  const ranges = fileSpeedRanges(view);
  return speeds.length === 0 ? 'speed set by the machine' : speeds.map(s => speedList([s], ranges, '')).join(', ');
}

/**
 * The one tick that confirms what applies (OD-32). It is off while Start waits, with the same reason: a tick set before
 * the zero is read would be for a zero nobody saw, and the read would take it back.
 */
export function confirmTick({ ready, ticked, setTicked, startWaits }: Pick<PanelState, 'ready' | 'ticked' | 'setTicked' | 'startWaits'>): ComponentChild {
  const off = startWaits === null ? {} : { disabled: true, title: startWaits };
  // The guard counts from the drawing, not from the end of the wait: a tick that is on for the eye is taken.
  return h('label', { key: 'confirm-start', class: 'job-tick ready-tick', 'data-job': 'confirm-start', ...pressGuard(true) }, h('input', { type: 'checkbox', checked: ticked, ...off, 'data-job': 'confirm-start-box', onChange: (e: Event) => setTicked((e.currentTarget as HTMLInputElement).checked) }), ' ', tickText(ready.tick, ready.toolIn?.name));
}

function startWords(panel: PanelState, file: string): string {
  const { startsSpindle, board, cut, zero, sp, established, view } = panel;
  // Plain words in C30 (where the job cuts from); the board's numbers under Details.
  // The system is the one the file cuts in, not the one the board is in (cutZero.ts).
  const { temporaryInForce } = offsetsView(view);
  const active = [cut.systems.join(', '), temporaryInForce ? 'G92' : null].filter(Boolean).join(' with ');
  const where = c30ZeroWords(board, zero, sp, established);
  return c30({ file, workZero: active ? where + ' (' + active + ')' : where, spindle: startsSpindle ? `starts with ${speedsText(panel)}` : 'not used' });
}

function startTexts(panel: PanelState): { readonly safety?: string; readonly text: string }[] {
  const { cut, ready, startsSpindle, zero } = panel;
  const numbers = cutZeroText(cut);
  const zeroNumbers = c30ZeroNumbers(numbers);
  return [
    ...(zeroNumbers === null ? [] : [{ text: zeroNumbers }]),
    ...(ready.tick.includes('workZero') && numbers !== null ? [{ safety: 'C31', text: c31({ board: numbers, plan: zero.planText }) }] : []),
    ...(ready.tick.includes('unhomed') ? [{ safety: 'C36', text: c36() }] : []),
    ...(startsSpindle ? [{ safety: 'C32', text: c32({ speeds: speedsText(panel) }) }] : []),
  ];
}

export function startQuestion(panel: PanelState, onHome: () => void): ComponentChild {
  const { modal, job, state, setModal, ready } = panel;
  if ((modal !== 'start' && modal !== 'again') || job === null || state.fileName === null) return null;
  const ask = ready.travelAsk;
  const text = startWords(panel, state.fileName);
  const texts = startTexts(panel);
  const onCancel = () => setModal(null);
  if (ask === null) {
    return h(ConfirmCard, { text, confirm: 'Start job', guarded: true, safety: 'C30', onCancel, onConfirm: () => panel.start(null) }, h(Details, { texts }));
  }
  return h(TravelModal, {
    ask,
    start: h('div', { class: 'start-words' },
      h('p', { 'data-safety': 'C30' }, text),
      modal === 'again' && ready.tick.length > 0 ? confirmTick(panel) : null),
    texts,
    wait: !panel.mayStart,
    tick: panel.startTick,
    ...(ask.kind === 'past' && ask.homeable ? { onHome } : {}),
    onZero: () => {
      setModal(null);
      // Wait for the dialog to release inert and restore its opener.
      const system = ask.kind === 'past' ? ask.select : null;
      requestAnimationFrame(() => system ? selectSystemFirst(system) : setWorkZeroFirst());
    },
    onStart: () => panel.start(ask.text),
    onCancel,
  });
}
