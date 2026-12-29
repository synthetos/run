import { effect, signal } from '@preact/signals';
import { isProjectShape, type Project } from '@synthetos/library';
import { canEdit, memberKey, retired } from '../memberScope.ts';
import { afterLoad } from '../workspace/storage.ts';

interface Draft { base: Project; text: string }
export const descriptionDrafts = signal(new Map<string, Draft>());
const key = () => memberKey('run.project-descriptions.v1');

// The owner can recover the tab copy later. Drop the visible map even if a live port defers reload.
effect(() => { if (retired.value) descriptionDrafts.value = new Map(); });

// Recover only within the same tab and subject. Keep the original revision for conflict detection.
afterLoad(() => {
  if (memberKey('') === '') return;
  try {
    const rows: unknown = JSON.parse(sessionStorage.getItem(key()) ?? '[]');
    if (!Array.isArray(rows)) return;
    const drafts = new Map<string, Draft>();
    for (const row of rows as Partial<Draft>[]) {
      if (row && isProjectShape(row.base) && typeof row.text === 'string') drafts.set(row.base.id, { base: row.base, text: row.text });
    }
    descriptionDrafts.value = drafts;
  } catch { /* Blocked storage or invalid drafts. */ }
});

export function rememberDescription(base: Project, text: string): void {
  if (!canEdit()) return;
  const drafts = new Map(descriptionDrafts.peek());
  if (text === base.description) drafts.delete(base.id);
  else drafts.set(base.id, { base, text });
  descriptionDrafts.value = drafts;
  if (memberKey('') === '') return;
  try {
    if (drafts.size) sessionStorage.setItem(key(), JSON.stringify([...drafts.values()]));
    else sessionStorage.removeItem(key());
  } catch { /* The in-memory draft still participates in the sign-out prompt. */ }
}
