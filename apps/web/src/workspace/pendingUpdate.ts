import type { LiveView } from './model.ts';

export function pendingRestore(view: LiveView | null): string | null {
  const post = view?.message?.postFlash ?? null;
  if (post !== null && post.phase !== 'clear' && post.boardId === view?.message?.snapshot.identity?.id) {
    return post.phase === 'switchCheck' ? 'Check your limit switches. The update changed the switch settings.' : post.phase === 'restoreRequired' ? 'Restore your settings: the update changed them. Jobs, jog and settings changes are locked.' : 'Reading the settings after the update.';
  }
  return null;
}

export function pendingUpdate(view: LiveView | null): string | null {
  return pendingRestore(view) ?? (view?.message?.oldFirmware ? 'Firmware update needed' : null);
}
