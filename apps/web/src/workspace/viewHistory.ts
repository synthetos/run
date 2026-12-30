import { useLayoutEffect, useRef, useState } from 'preact/hooks';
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

export function restoreView([current, here]: readonly [ViewId, number | null], hash: string, state: unknown, show: (id: ViewId) => void): void {
  const view = readView(hash);
  if (!view || view === current) return;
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

export function useViewHistory(needsCheck: boolean, identified: boolean): readonly [ViewId, (view: ViewId) => void] {
  const [current, show] = useState<ViewId>('job');
  const landing = useRef(false);
  const focus = useRef(false);
  useLayoutEffect(() => {
    const initial = readView(location.hash);
    if (!initial) return;
    landing.current = initial !== 'job';
    show(initial);
    if (indexOf(history.state) === null) history.replaceState({ ...history.state, runView: 0 }, '');
  }, []);
  // Only the restored landing view yields to the initial machine check. A deliberate
  // visit to Board (including a firmware reconnect) keeps its normal behaviour.
  useLayoutEffect(() => {
    if (!landing.current) return;
    if (needsCheck) {
      history.replaceState(history.state, '', '#job');
      show('job');
    }
    if (needsCheck || identified) landing.current = false;
  }, [needsCheck, identified]);
  useLayoutEffect(() => {
    if (focus.current) focusHeading(current);
    focus.current = false;
    const here = indexOf(history.state);
    const restore = (event: PopStateEvent): void => {
      restoreView([current, here], location.hash, event.state, view => {
        landing.current = false;
        focus.current = true;
        show(view);
      });
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [current]);
  return [current, view => {
    landing.current = false;
    if (view === current) return;
    history.pushState({ runView: (indexOf(history.state) ?? 0) + 1 }, '', '#' + view);
    show(view);
  }];
}
