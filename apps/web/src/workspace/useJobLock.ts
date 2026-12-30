import { useEffect, useLayoutEffect } from 'preact/hooks';
import { screenLock } from '../machine-worker/wakeLock.ts';
import type { LiveView } from './model.ts';

export function useJobLock(view: LiveView): void {
  const snapshot = view.message?.snapshot;
  const phase = snapshot?.job?.phase;
  const interrupted = snapshot?.overlays.some(o => o === 'FAULT' || o === 'LOST') === true;
  // Retire the finished run before the Run panel arms a new review in its effect.
  useLayoutEffect(() => {
    screenLock.observe(phase, snapshot?.overlays ?? []);
  }, [phase, interrupted, snapshot?.job?.endedAt]);
  useEffect(() => {
    const visible = () => { if (!document.hidden) void screenLock.visible(); };
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, []);
}
