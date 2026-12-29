import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';

// Short-lived fields belong to their mounted editor. Description drafts
// have a longer lifetime because they survive project navigation.
export const pendingEditors = signal(0);
export function usePendingEdit(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    pendingEditors.value++;
    return () => { pendingEditors.value--; };
  }, [dirty]);
}
