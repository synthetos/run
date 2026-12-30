import { restoreChanges, settingsSchemaFor, validate, type SettingValue, type IssueCode } from '@synthetos/schema';
import { completeStockBackup } from './stockBackup.ts';

const intrinsic = new Set<IssueCode>(['notInteger', 'belowMinimum', 'range', 'enum', 'hwAllowed']);

/** A complete TG snapshot can contain values EN cannot accept. Compare
 * equal values first. Never skip missing reads or interdependent errors:
 * the ordinary write planner must still validate the remaining set. */
export function mappedRestore(dialect: string, baseline: Readonly<Record<string, SettingValue>>,
  board: Readonly<Record<string, SettingValue>>, fb?: number) {
  const diff = restoreChanges(dialect, baseline, board, fb);
  const kept: string[] = [];
  if (dialect !== 'tinyg-en' || !completeStockBackup(baseline)) return { diff, kept };
  const schema = settingsSchemaFor(dialect);
  const skipped = [...diff.skipped];
  const changes = diff.changes.filter(({ key, value }) => {
    const current = board[key];
    if (typeof current !== 'number' || !Number.isFinite(current)) return true;
    const issue = validate({ [key]: value }, schema).find(i => i.key === key && intrinsic.has(i.code));
    if (!issue) return true;
    kept.push(key + ' (' + current + ')');
    skipped.push({ key, reason: issue.message });
    return false;
  });
  return { diff: { ...diff, changes, skipped }, kept };
}
