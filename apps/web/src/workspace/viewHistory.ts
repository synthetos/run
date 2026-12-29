import { useLayoutEffect, useState } from 'preact/hooks';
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
  return Array.from(document.querySelectorAll('dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"]'))
    .some(el => el.getClientRects().length > 0);
}

function indexOf(state: unknown): number | null {
  const index = (state as { runView?: unknown } | null)?.runView;
  return typeof index === 'number' && Number.isSafeInteger(index) ? index : null;
}

export function useViewHistory(): readonly [ViewId, (view: ViewId) => void] {
  const [current, show] = useState<ViewId>('job');
  useLayoutEffect(() => {
    const initial = readView(location.hash);
    if (initial) show(initial);
    if (indexOf(history.state) === null) history.replaceState({ ...history.state, runView: 0 }, '');
  }, []);
  useLayoutEffect(() => {
    const here = indexOf(history.state);
    const restore = (event: PopStateEvent): void => {
      const view = readView(location.hash);
      if (!view || view === current) return;
      const target = indexOf(event.state);
      if (blocked(view)) {
        // Undo the traversal, preserving the dialog, its focus and the forward stack.
        if (target !== null && here !== null && target !== here) history.go(here - target);
        else history.replaceState({ runView: here }, '', '#' + current);
        return;
      }
      show(view);
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [current]);
  return [current, view => {
    if (view === current) return;
    history.pushState({ runView: (indexOf(history.state) ?? 0) + 1 }, '', '#' + view);
    show(view);
  }];
}
