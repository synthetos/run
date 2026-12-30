import { useLayoutEffect, useRef } from 'preact/hooks';
import { jobStep, librarySection } from './jobWorkflow.ts';
import { routeView, type ViewId } from './viewHistory.ts';

function useShortcutFocus(current: ViewId) {
  const destination = useRef<string | null>(null);
  // A shortcut can arrive before the Library or Analyze chunk mounts.
  const focus = (): void => {
    const selector = destination.current;
    if (!selector) return;
    const target = document.querySelector<HTMLElement>(selector);
    if (!target || target.closest('[hidden]')) return;
    destination.current = null;
    const bed = target.closest<HTMLDetailsElement>('[data-job-bed]');
    if (bed) {
      bed.open = true;
      target.tabIndex = -1;
      target.scrollIntoView({ block: 'nearest' });
    }
    if (document.activeElement === document.body || document.activeElement?.closest('[hidden]')) target.focus();
  };
  useLayoutEffect(focus, [current]);
  const request = (v: string): void => {
    destination.current = null;
    if (v === 'job-bed') destination.current = '[data-setup-section="bed"] h2';
    if (current === 'projects' && v === 'job') destination.current = '.job-panel-scroll';
    if (current === 'job' && v === 'analyze' && document.activeElement?.matches('[data-action="advisor-open"], [data-action="ready-analyze"]')) {
      destination.current = '.analyze-scroll';
    }
  };
  return { request, focus };
}

export function useViewShortcuts(current: ViewId, setCurrent: (view: ViewId) => void) {
  const focusShortcut = useShortcutFocus(current);
  const onView = (destination: string): void => {
    focusShortcut.request(destination);
    const v = destination === 'job-bed' ? 'machines' : destination;
    if (v === 'run' || v === 'setup') jobStep.value = v === 'setup' ? 'stock' : 'run';
    if (v === 'machines' || v === 'tools' || v === 'materials') librarySection.value = v;
    const target = routeView(v);
    if (target) setCurrent(target);
  };
  return { onView, focusShortcut };
}
