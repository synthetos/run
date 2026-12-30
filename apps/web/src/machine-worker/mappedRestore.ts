import { restoreChanges, settingsSchemaFor, validate, type SettingValue } from '@synthetos/schema';
import { completeStockBackup } from './stockBackup.ts';

import { restorePolicy } from './restorePolicy.ts';

/** A complete TG snapshot can contain values EN cannot accept. Compare
 * equal values first. Never skip missing reads or interdependent errors:
 * the ordinary write planner must still validate the remaining set. */
export function mappedRestore(dialect: string, baseline: Readonly<Record<string, SettingValue>>,
  board: Readonly<Record<string, SettingValue>>, { fb, sourceFb }: { fb: number | null | undefined; sourceFb: number | null | undefined }) {
  const diff = restoreChanges(dialect, baseline, board, fb ?? undefined);
  const kept = diff.skipped.filter(skip => skip.keepRange).map(({ key }) =>
    key + ' (backup ' + baseline[key] + ', board ' + (board[key] ?? '—') + ')');
  const migration = restorePolicy['tinyg-en']['tinyg-440'];
  if (dialect !== 'tinyg-en' || !sourceFb || !migration.builds.includes(sourceFb) || !completeStockBackup(baseline)) return { diff, kept };
  const schema = settingsSchemaFor(dialect);
  const skipped = [...diff.skipped];
  const changes = diff.changes.filter(({ key, value }) => {
    if (!migration.outOfRange.includes(key) || !Number.isFinite(value)) return true;
    const current = board[key];
    if (typeof current !== 'number' || !Number.isFinite(current)) return true;
    const issue = validate({ [key]: value }, schema).find(i => i.key === key && (i.code === 'range' || i.code === 'belowMinimum'));
    if (!issue) return true;
    kept.push(key + ' (backup ' + value + ', board ' + current + ')');
    skipped.push({ key, reason: issue.message });
    return false;
  });
  return { diff: { ...diff, changes, skipped }, kept };
}
