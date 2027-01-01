import { h, type ComponentChild } from 'preact';
import { blockAction } from '../ControlBlockCard.tsx';
import { confirmFor, requestHome } from '../homing.ts';
import { POSITION_AXES } from '../homeControls.ts';
import { savePlan } from '../jobUi.ts';
import { noteAction } from '../notes/noteActions.ts';
import type { ReadyActionId } from './readyModel.ts';
import type { BlockActionId } from '../controlBlock.ts';
import type { MotionAxis } from '../../machine-worker/rpc.ts';
import { editToolAction, useFileToolAction } from '../ToolMismatchNotes.tsx';
import { panelFooter } from '../views/run/PanelShell.tsx';
import { missingCutter, openMissingTool } from '../views/check/verdict.ts';
import { jobStep } from '../jobWorkflow.ts';
import { checkTime } from '../views/check/checkFacts.ts';
import { ReadyList } from './ReadyList.tsx';
import { refusedBody } from './runCopy.ts';
import { askUnknownAgain } from '../unknownModal.ts';
import { showZeroAgain } from '../zeroAgain.ts';
import { ChoiceModal } from './ChoiceModal.ts';
import { confirmTick, startQuestion, type PanelState } from './StartQuestion.tsx';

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
  const { model, setModal, ready } = panel;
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
        return showZeroAgain();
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
    if (ready.tick.length > 0 || ready.travelAsk !== null) setModal('start');
    else panel.start(null);
  };
  return { act, begin };
}

type Actions = ReturnType<typeof actions>;

function startButton({ canStart, starting, pressWaits, ready }: PanelState, begin: Actions['begin']) {
  return h(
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
  );
}

function footer(panel: PanelState, begin: Actions['begin']): ComponentChild {
  const { ready, note } = panel;
  return h('div', { class: 'ready-footer' },
    ready.tick.length === 0 ? null : confirmTick(panel),
    note === null ? null : h('p', { class: 'unavailable', role: 'status' }, note),
    panelFooter('run', startButton(panel, begin)));
}

/** The question that is open, if any. A job that did not start shows its receipt, and its question over it. */
export function runDialogs(panel: PanelState): ComponentChild {
  const { modal, setModal, hv, motion, setNote, ui } = panel;
  if (ui.active || modal === null) return null;
  if (typeof modal === 'string') return startQuestion(panel, () => home(panel));
  if ('refused' in modal) return h(ChoiceModal, { title: 'The job didn’t start.', body: refusedBody(modal.refused), choices: [{ id: 'refused-ok', label: 'OK', primary: true, onClick: () => setModal(null) }] });
  return confirmFor(modal.home, hv, (c) => {
    setModal(null);
    void motion?.(c).then(setNote);
  }, () => setModal(null));
}

export function runActions(panel: PanelState, onView?: (view: 'analyze' | 'tools') => void, bar = false): ComponentChild {
  const { act, begin } = actions(panel, onView);
  if (panel.ui.active) return null;
  const list = h(ReadyList, { items: panel.ready.items, onAction: act, wait: panel.pressWaits });
  if (bar && panel.result) {
    const time = checkTime(panel.result);
    return h('div', { class: 'ready-bar' },
      h('div', null, h('strong', null, h('span', null, 'Ready'), time === 'Not known yet' ? null : ', '+time.toLowerCase()), list),
      startButton(panel, begin));
  }
  return h(
    'div',
    { class: 'job-steps run-panel', 'data-job': 'steps' },
    h('div', { class: 'ready-scroll' }, list),
    // The tick and Start, right under the list (the list folds what passed, so they fit without scrolling).
    footer(panel, begin),
    runDialogs(panel),
  );
}
