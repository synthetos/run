import { Fragment, h, type ComponentChildren, type ComponentChild } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { ContextHelp } from '../../../shell/ContextHelp.tsx';
import { CLAMPS_NOT_CHECKED } from '../../placeTravel.ts';
import { JOB_STEPS, jobStep, uiLevel, type JobStep } from '../../jobWorkflow.ts';
import { nextStep } from '../../passedSteps.ts';

const HELP: Record<JobStep, string | (() => ComponentChild)> = {
  zero: () => h(Fragment, null, 'Your CAM program set zero when it made the file. Run never changes the file’s coordinates. Set the same point on the machine: jog there and press Zero. Run then uses the board’s zero for this job. ',
      h('span', { 'data-place': 'clamps' }, CLAMPS_NOT_CHECKED)),
  stock: 'The block you will cut. Run checks the cut fits it and draws it in the 3D view. Width runs left to right, depth front to back.',
  file: 'Open the G-code file your CAM program saved. Run reads it and never changes it.',
  check: 'Run read every line. Feeds and speeds are checked in Analyze.',
  run: 'Run checks the machine, the file and the zero before the job starts. Each row says what it found and what to do.',
};

export function panelFooter(step: JobStep, primary: ComponentChild, secondary?: ComponentChild): ComponentChild {
  const back = JOB_STEPS[JOB_STEPS.findIndex(item => item.id === step) - 1];
  return h('div', { class: step === 'run' ? 'ready-buttons' : 'job-step-actions' },
    secondary ?? (back ? h('button', { type: 'button', class: 'small', 'data-action': 'job-step-back', onClick: () => { jobStep.value = back.id; } }, 'Back') : null),
    primary);
}

/**
 * `above`: a block right above the footer, outside the part that scrolls, so it keeps its place. `zeroOpen`: in the
 * Zero step the zero is the next press, so Next works and is not blue.
 */
export function PanelShell({ checkAction, active, fileOpen, children, tool, above, runFooter, zeroOpen = false }: { checkAction?: ComponentChild; readonly zeroOpen?: boolean; readonly above?: ComponentChild; runFooter?: ComponentChild; tool?: boolean; readonly active: boolean; readonly fileOpen?: boolean; readonly children?: ComponentChildren }): ComponentChild {
  const step = jobStep.value;
  const index = JOB_STEPS.findIndex((s) => s.id === step);
  const next = JOB_STEPS[index + 1];
  const waiting = step === 'file' && !fileOpen;
  const title = {
    file: 'File',
    stock: 'Stock',
    zero: 'Zero',
    check: 'Check',
    run: tool ? 'Tool change' : 'Run',
  }[step];
  const help = HELP[step];
  const panel = useRef<HTMLDivElement>(null);
  const footerNavigation = useRef(false);
  // The sample buttons disappear before the file readout arrives. Keep the
  // previous File height just for that handoff, without retaining stale controls.
  const fileHeight = useRef(0);
  useLayoutEffect(() => {
    const card = panel.current?.parentElement;
    if (!card) return;
    const opening = step === 'file' && card.querySelector('.job-file-block[aria-busy=true]');
    if (opening && fileHeight.current) card.style.height = fileHeight.current + 'px';
    else {
      card.style.removeProperty('height');
      fileHeight.current = step === 'file' ? card.offsetHeight : 0;
    }
  });
  // Reserve the taller of the last ready card and its receipt for the
  // handoff back to Start. Never reserve space for a different file.
  const readyHeight = useRef(0);
  const againHeight = useRef(0);
  useLayoutEffect(() => {
    const card = panel.current?.parentElement;
    if (!card) return;
    if (!fileOpen) readyHeight.current = againHeight.current = 0;
    const height = card.querySelector('[data-action="run-again"]') ? readyHeight.current : againHeight.current;
    card.style.setProperty('--again-height', height + 'px');
  });
  // Footer navigation moves focus to the new panel.
  const trackNavigation = (event: Event) => {
    const card = panel.current?.parentElement;
    if (card && event.target instanceof Element) {
      if (step === 'file') fileHeight.current = card.offsetHeight;
      if (event.target.closest('[data-action="start-job"]')) {
        readyHeight.current = card.getBoundingClientRect().height;
        againHeight.current = 0;
      }
      if (event.target.closest('[data-action="run-again"]')) againHeight.current = card.getBoundingClientRect().height;
    }
    footerNavigation.current = event.target instanceof Element &&
      event.target.closest('[data-action="job-step-back"], [data-action="job-step-next"]') !== null;
  };
  useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
    // Automatic transitions must not steal keyboard focus.
    if (footerNavigation.current) panel.current?.focus({ preventScroll: true });
    footerNavigation.current = false;
  }, [step]);
  return h('aside', { class: 'job-work-panel', id: 'job-work-panel', 'aria-label': 'Job preparation', onClickCapture: trackNavigation },
    h('header', { class: 'job-panel-heading' },
      h('h2', null, title),
      uiLevel.value.value === 'advanced' ? h('span', { class: 'job-advanced' }, 'Advanced') : null,
      h(ContextHelp, { id: 'panel-help-' + step, label: title, below: true }, typeof help === 'string' ? help : help())),
    h('div', { ref: panel, role: 'region', 'aria-label': JOB_STEPS[index]?.label, class: `job-panel-scroll${step === 'run' && !active ? ' run-mode' : ''}`, tabindex: 0,
      onKeyDown: (event: KeyboardEvent) => {
        if (checkAction || !next || waiting || event.target !== event.currentTarget || event.defaultPrevented || event.key !== 'Enter' ||
            event.repeat || event.isComposing || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
        event.preventDefault();
        nextStep(step, next.id);
      },
    }, children),
    above,
    next ? panelFooter(step, checkAction ?? h('button', { type: 'button', class: step === 'zero' && zeroOpen ? 'small' : 'small primary', 'data-action': 'job-step-next', disabled: waiting,
      onClick: () => nextStep(step, next.id) }, 'Next: ' + next.label)) : runFooter);
}
