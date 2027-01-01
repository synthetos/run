import { fileSpeedRanges, speedList } from './boardSpeed.ts';
import { h, type ComponentChild } from 'preact';
import { blockAction } from '../ControlBlockCard.tsx';
import { confirmFor, requestHome } from '../homing.ts';
import { POSITION_AXES } from '../homeControls.ts';
import { cutZeroText } from '../cutZero.ts';
import { savePlan, type JobSnapshot } from '../jobUi.ts';
import { noteAction } from '../notes/noteActions.ts';
import type { ReadyActionId } from './readyModel.ts';
import type { BlockActionId } from '../controlBlock.ts';
import type { PanelState as RunState } from './runPanelState.ts';
import { c30, c31, c32, c36 } from '@synthetos/safety';
import type { MotionAxis } from '../../machine-worker/rpc.ts';
import { editToolAction, useFileToolAction } from '../ToolMismatchNotes.tsx';
import { ConfirmCard } from '../ui.ts';
import { panelFooter } from '../views/run/PanelShell.tsx';
import { missingCutter, openMissingTool } from '../views/check/verdict.ts';
import { offsetsView } from '../motion.ts';
import { jobStep } from '../jobWorkflow.ts';
import { c30ZeroNumbers, c30ZeroWords } from './c30Zero.ts';
import { ReadyList } from './ReadyList.tsx';
import { refusedBody, tickText } from './runCopy.ts';
import { TravelModal } from './TravelModal.tsx';
import { askUnknownAgain } from '../unknownModal.ts';
import { selectSystemFirst, setWorkZeroFirst } from './zeroFirst.ts';
import { ChoiceModal, Details } from './ChoiceModal.ts';

/** `start`: Start itself (startJob.ts), after the questions here are answered. */
type PanelState = RunState & { readonly start: () => void };

function speedsText(job: JobSnapshot | null, view: PanelState['view']): string {
  const speeds = job?.report?.speeds ?? [];
  // In plain words (C12): "16 000 rpm", not the G-code word "S16000".
  const ranges = fileSpeedRanges(view);
  return speeds.length === 0 ? 'speed set by the machine' : speeds.map(s => speedList([s], ranges, '')).join(', ');
}

function homeFromRun(panel: PanelState, axes: readonly MotionAxis[], kind: 'home' | 'position' = 'home'): void {
  requestHome({ kind, axes }, home => panel.setModal({ home }), command => {
    panel.setModal(null);
    void panel.motion?.(command).then(panel.setNote);
  });
}

function home(panel: PanelState): void {
  const { ready, hv } = panel;
  const axes = ready.travelAsk?.kind === 'past' && ready.travelAsk.homeable ? [ready.travelAsk.axis.toLowerCase() as MotionAxis] : hv.configured;
  homeFromRun(panel, axes);
}

/** Home, Set machine zero (G28.3, no motion) and the Position panel's block actions, each with its own question. */
function machineAction(id: BlockActionId | 'home' | 'machine-zero', panel: PanelState): void {
  if (id === 'home') home(panel);
  else if (id === 'machine-zero') homeFromRun(panel, POSITION_AXES, 'position');
  else blockAction(id, panel.model);
}

function localAction(id: 'edit-tool' | 'use-file-tool' | 'save-zero', panel: PanelState): void {
  const { board, key, planTick, setPlanTick, firstMismatch } = panel;
  switch (id) {
    case 'edit-tool':
      if (firstMismatch !== undefined) noteAction(editToolAction(firstMismatch.number))?.();
      return;
    case 'use-file-tool':
      if (firstMismatch !== undefined) noteAction(useFileToolAction(firstMismatch.number))?.();
      return;
    case 'save-zero':
      if (panel.zero.source === 'none' && panel.cut.known && board !== null && key !== null) {
        savePlan(key, board);
        setPlanTick(planTick + 1);
      }
      return;
  }
}

function checkAgain({ state, text, send, setNote }: PanelState) {
  if (state.fileName !== null && text !== null) {
    void send?.({ op: 'load', name: state.fileName, text, c22: false }).then(setNote);
  }
}

function actions(panel: PanelState, onView?: (view: 'analyze' | 'tools') => void) {
  const { model, setModal, ready, travelOk, travelText } = panel;
  const act = (id: ReadyActionId): void => {
    switch (id) {
      case 'connect':
        model?.actions.value?.connect();
        return;
      case 'verify':
        askUnknownAgain(model);
        return;
      case 'recheck':
        return checkAgain(panel);
      case 'place':
        jobStep.value = 'zero';
        return;
      case 'analyze':
        onView?.(id);
        return;
      case 'tools':
        return openMissingTool(panel.result && missingCutter(panel.result), onView);
      case 'edit-tool':
      case 'use-file-tool':
      case 'save-zero':
        return localAction(id, panel);
      default:
        machineAction(id, panel);
    }
  };
  const begin = (): void => {
    if (ready.travelAsk !== null && travelOk !== travelText) setModal('travel');
    else if (ready.tick.length > 0 || ready.travelAsk !== null) setModal('start');
    else panel.start();
  };
  return { act, begin };
}

type Actions = ReturnType<typeof actions>;

function footer({ ready, ticked, setTicked, note, canStart, pressWaits, starting }: PanelState, begin: Actions['begin']): ComponentChild {
  return h(
    'div',
    { class: 'ready-footer' },
    ready.tick.length === 0
      ? null
      : h('label', { class: 'job-tick ready-tick', 'data-job': 'confirm-start' }, h('input', { type: 'checkbox', checked: ticked, 'data-job': 'confirm-start-box', onChange: (e: Event) => setTicked((e.currentTarget as HTMLInputElement).checked) }), ' ', tickText(ready.tick, ready.toolIn?.name)),
    note === null ? null : h('p', { class: 'unavailable', role: 'status' }, note),
    panelFooter('run',
      h(
        'button',
        {
          type: 'button',
          class: 'primary start-job',
          'data-action': 'start-job',
          'data-machine-control': 'start',
          ...(canStart ? { onClick: begin } : { disabled: true }),
          title: canStart || starting ? 'Start the job' : pressWaits ?? (ready.blocked ? 'Clear the items marked ✕ first.' : 'Tick the confirmation first.'),
        },
        'Start job',
      ),
    ),
  );
}

function travelDialog({ modal, ready, setModal, setTravelOk, travelText }: PanelState, act: Actions['act']): ComponentChild {
  const select = ready.travelAsk?.kind === 'past' ? ready.travelAsk.select : null;
  return modal === 'travel' && ready.travelAsk !== null
    ? h(TravelModal, {
        ask: ready.travelAsk,
        ...(ready.travelAsk.kind === 'past' && ready.travelAsk.homeable ? { onHome: () => act('home') } : {}),
        onZero: () => {
          setModal(null);
          // Wait for the dialog to release inert and restore its opener.
          requestAnimationFrame(() => select ? selectSystemFirst(select) : setWorkZeroFirst());
        },
        onStart: () => {
          setTravelOk(travelText);
          setModal('start');
        },
        onCancel: () => setModal(null),
      })
    : null;
}

function startDialog(panel: PanelState): ComponentChild {
  const { startsSpindle, job, board, cut, zero, sp, established, modal, state, setModal, ready } = panel;
  const spindleWords = startsSpindle ? `starts with ${speedsText(job, panel.view)}` : 'not used';
  // Plain words in C30 (where the job cuts from); the board's numbers under Details.
  // The system is the one the file cuts in, not the one the board is in (cutZero.ts).
  const { temporaryInForce } = offsetsView(panel.view);
  const active = [cut.systems.join(', '), temporaryInForce ? 'G92' : null].filter(Boolean).join(' with ');
  const where = c30ZeroWords(board, zero, sp, established);
  const workZeroWords = active ? where + ' (' + active + ')' : where;
  const numbers = cutZeroText(cut);
  const zeroNumbers = c30ZeroNumbers(numbers);
  return modal === 'start' && job !== null && state.fileName !== null
    ? h(
        ConfirmCard,
        {
          text: c30({ file: state.fileName, workZero: workZeroWords, spindle: spindleWords }),
          confirm: 'Start job',
          safety: 'C30',
          onCancel: () => setModal(null),
          onConfirm: panel.start,
        },
        h(Details, {
          texts: [
            ...(zeroNumbers === null ? [] : [{ text: zeroNumbers }]),
            ...(ready.tick.includes('workZero') && numbers !== null ? [{ safety: 'C31', text: c31({ board: numbers, plan: zero.planText }) }] : []),
            ...(ready.tick.includes('unhomed') ? [{ safety: 'C36', text: c36() }] : []),
            ...(startsSpindle ? [{ safety: 'C32', text: c32({ speeds: speedsText(job, panel.view) }) }] : []),
          ],
        }),
      )
    : null;
}

export function runActions(panel: PanelState, onView?: (view: 'analyze' | 'tools') => void): ComponentChild {
  const { ready, modal, setModal, hv, motion, setNote, ui } = panel;
  const { act, begin } = actions(panel, onView);
  if (ui.active) return null;
  return h(
    'div',
    { class: 'job-steps run-panel', 'data-job': 'steps' },
    h('div', { class: 'ready-scroll' }, h(ReadyList, { items: ready.items, onAction: act, wait: panel.pressWaits })),
    // The tick and Start, right under the list (the list folds what passed, so they fit without scrolling).
    footer(panel, begin),
    travelDialog(panel, act),
    startDialog(panel),
    modal !== null && typeof modal === 'object' && 'refused' in modal
      ? h(ChoiceModal, { title: 'The job didn’t start.', body: refusedBody(modal.refused), choices: [{ id: 'refused-ok', label: 'OK', primary: true, onClick: () => setModal(null) }] })
      : null,
    modal !== null && typeof modal === 'object' && 'home' in modal
      ? confirmFor(modal.home, hv, (c) => {
          setModal(null);
          void motion?.(c).then(setNote);
        }, () => setModal(null))
      : null,
  );
}
