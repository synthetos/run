import { planSettingsWrite, type PlannedChange } from '@synthetos/schema';
import { CHECK_BOARD, LINK_CHANGED, currentSettings, guardFailure, valuesMatch, type SettingGuard } from '../machine-worker/settingGuard.ts';
import type { WorkerStatus } from '../machine-worker/rpc.ts';
import type { BackupFile } from './backup.ts';

type Snapshot = WorkerStatus['session'];
export interface RevertPlan {
  readonly guard: SettingGuard;
  readonly changes: readonly PlannedChange[];
}
export interface RevertResult {
  readonly revert?: RevertPlan | null;
  readonly revertReason?: string;
}

interface Written {
  readonly key: string;
  readonly to: number;
  readonly status: string;
  readonly outcome?: string | undefined;
}

export function reversePlan(s: Snapshot, epoch: number, file: BackupFile, steps: readonly Written[]): RevertResult {
  const touched = steps.filter(x => x.status === 'verified' || (x.status === 'failed' && x.outcome !== 'refused'));
  if (!touched.length) return {};
  const { id, fb, fbs, dialect } = file.board;
  if (!s.settingWrite || !id || fb === null || dialect !== s.classification?.dialectId) return { revertReason: LINK_CHANGED };
  const expected = Object.fromEntries(touched.map(x => [x.key, x.to]));
  const guard = { writeId: s.settingWrite.id, boardId: id, epoch, fb, fbs, expected };
  const reason = guardFailure(s, guard);
  if (reason) return { revertReason: reason };
  const proposed = [];
  for (const { key } of touched) {
    const value = file.tokens[key];
    if (typeof value !== 'number') return { revertReason: CHECK_BOARD };
    proposed.push({ key, value });
  }
  const plan = planSettingsWrite(dialect, proposed, currentSettings(s, dialect));
  if (!plan.ok) return { revertReason: plan.refused.map(r => r.message).join(' ') };
  return plan.changes.length ? { revert: { changes: plan.changes, guard } } : {};
}

// The mandatory backup is a fresh group read, even if the connection never
// changed. Never overwrite an intervening edit discovered during that read.
export function checkBackup(file: BackupFile, guard: SettingGuard): void {
  const { id, fb, fbs, dialect } = file.board;
  if (id !== guard.boardId || fb !== guard.fb || fbs !== guard.fbs) throw new Error(LINK_CHANGED);
  if (!valuesMatch(dialect, guard, file.tokens)) throw new Error(CHECK_BOARD);
}

export function afterVerified(guard: SettingGuard, key: string, value: number, writeId: number): SettingGuard {
  return { ...guard, writeId, expected: { ...guard.expected, [key]: value } };
}
