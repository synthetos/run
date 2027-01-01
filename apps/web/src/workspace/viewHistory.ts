import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { JOB_STEPS, jobStep, type JobStep } from './jobWorkflow.ts';
import type { IconName } from './icons.ts';

export type ViewId = 'job' | 'library' | 'board' | 'projects' | 'analyze' | 'settings' | 'safety';

export const VIEWS: readonly { readonly id: ViewId; readonly label: string; readonly icon: IconName; readonly bottom?: boolean }[] = [
  { id: 'job', label: 'Job', icon: 'setup' },
  { id: 'library', label: 'Library', icon: 'materials' },
  { id: 'board', label: 'Board', icon: 'board' },
  { id: 'projects', label: 'Projects', icon: 'projects' },
  { id: 'analyze', label: 'Analyze', icon: 'analyze' },
  { id: 'settings', label: 'Preferences', icon: 'settings', bottom: true },
  { id: 'safety', label: 'Safety', icon: 'safety' },
];

export function routeView(name: string): ViewId | null {
  if (name === 'run' || name === 'setup') return 'job';
  if (name === 'machines' || name === 'tools' || name === 'materials') return 'library';
  return VIEWS.find(v => v.id === name)?.id ?? null;
}

// The URL contains only a view. Never replay a shortcut, file, board or job command.
export function readView(hash: string): ViewId | null {
  if (!hash) return 'job';
  return VIEWS.find(v => '#' + v.id === hash)?.id ?? null;
}

function blocked(view: ViewId): boolean {
  const button = document.querySelector<HTMLButtonElement>(`[data-region="rail"] [data-view="${view}"]`);
  if (!button || button.disabled || button.closest('[inert]')) return true;
  return hasVisibleDialog();
}

export function hasVisibleDialog(): boolean {
  return Array.from(document.querySelectorAll('dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"]'))
    .some(el => el.getClientRects().length > 0);
}

function indexOf(state: unknown): number | null {
  const index = (state as { runView?: unknown } | null)?.runView;
  return typeof index === 'number' && Number.isSafeInteger(index) ? index : null;
}

export function storedStep(state: unknown): JobStep | undefined {
  const step = (state as { step?: unknown } | null)?.step;
  return JOB_STEPS.find(item => item.id === step)?.id;
}

export function returnFromAnalyze(): boolean {
  if (typeof history === 'undefined' || !history.state?.fromJob || history.length < 2 || readView(location.hash) !== 'analyze') return false;
  history.back();
  return true;
}

function entry(view: ViewId, runView: number) {
  return view === 'job' ? { runView, step: jobStep.peek() } : { runView };
}

export function restoreView([current, here]: readonly [ViewId, number | null], hash: string, state: unknown, show: (id: ViewId) => void): void {
  const view = readView(hash);
  if (!view || (view === current && (view !== 'job' || !storedStep(state)))) return;
  if (blocked(view)) {
    const target = indexOf(state);
    if (target !== null && here !== null && target !== here) history.go(here - target);
    return;
  }
  show(view);
}

function focusHeading(view: ViewId): void {
  const pane = document.querySelector<HTMLElement>(`[data-screen="${view}"]`);
  const heading = Array.from(pane?.querySelectorAll<HTMLElement>('h1, h2, h3') ?? [])
    .find(el => el.getClientRects().length > 0) ?? pane;
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({preventScroll:true});
  }
}

export function useViewHistory(needsCheck: boolean, identified: boolean, active: boolean): readonly [ViewId, (view: ViewId) => void] {
  const [current, show] = useState<ViewId>('job');
  const landing = useRef(false);
  const focus = useRef<false | "step" | "heading">(false);
  useLayoutEffect(() => {
    const initial = readView(location.hash);
    if (!initial) return;
    landing.current = initial !== 'job';
    const saved = storedStep(history.state);
    if (initial === 'job' && saved) jobStep.value = active ? 'run' : saved;
    show(initial);
    history.replaceState({ ...history.state, ...entry(initial, indexOf(history.state) ?? 0) }, '');
  }, []);
  // Only the restored landing view yields to the initial machine check. A deliberate
  // visit to Board (including a firmware reconnect) keeps its normal behaviour.
  useLayoutEffect(() => {
    if (!landing.current) return;
    if (needsCheck) {
      history.replaceState(entry('job', indexOf(history.state) ?? 0), '', '#job');
      show('job');
    }
    if (needsCheck || identified) landing.current = false;
  }, [needsCheck, identified]);
  useLayoutEffect(() => {
    if (focus.current === 'step') {
      document.querySelector<HTMLElement>('[data-job-step][aria-current="step"]')?.focus({ preventScroll: true });
    } else if (focus.current) focusHeading(current);
    focus.current = false;
    let here = indexOf(history.state);
    // The first notification describes the already visible step. A pop has
    // already selected its entry, so neither case should push another one.
    let initialStep = true;
    const unsubscribe = current === 'job' ? jobStep.subscribe(step => {
      if (initialStep || active || readView(location.hash) !== 'job' || storedStep(history.state) === step) return;
      // Returning to the step immediately behind us consumes that entry.
      // Otherwise browser Back after panel Back would move forward.
      if (history.state?.from === step && history.length > 1) {
        history.back();
        return;
      }
      const from = storedStep(history.state);
      here = (here ?? 0) + 1;
      history.pushState({ runView: here, step, from }, '', '#job');
    }) : undefined;
    initialStep = false;
    const restore = (event: PopStateEvent): void => {
      restoreView([current, here], location.hash, event.state, view => {
        landing.current = false;
        here = indexOf(event.state);
        const step = storedStep(event.state);
        const before = jobStep.peek();
        if (view === 'job' && step) jobStep.value = active ? 'run' : step;
        if (view === current) {
          // Our own history.back() above arrives here after the step has changed. The person may already be on
          // Start with the keyboard, so the focus moves only when this event is what changed the step.
          if (jobStep.peek() !== before) requestAnimationFrame(() => document.querySelector<HTMLElement>('.job-panel-scroll')?.focus({ preventScroll: true }));
          return;
        }
        focus.current = current === 'analyze' && view === 'job' ? 'step' : 'heading';
        show(view);
      });
    };
    window.addEventListener('popstate', restore);
    return () => {
      unsubscribe?.();
      window.removeEventListener('popstate', restore);
    };
  }, [current, active]);
  return [current, view => {
    landing.current = false;
    if (view === current) return;
    const state = entry(view, (indexOf(history.state) ?? 0) + 1);
    const fromJob = view === 'analyze' && current === 'job' && readView(location.hash) === 'job' && storedStep(history.state);
    history.pushState(fromJob ? { ...state, fromJob } : state, '', '#' + view);
    show(view);
  }];
}
