import type { SessionSnapshot } from '@synthetos/machine';
import { boardSettingsFrom, sameSetting, settingsReadGroups, type SettingValue } from '@synthetos/schema';

export interface SettingGuard {
  readonly notFitted?: true;
  readonly boardId: string;
  readonly epoch: number;
  readonly writeId: number;
  readonly fb: number;
  readonly fbs: string | null;
  readonly expected: Readonly<Record<string, number>>;
}

export const LINK_CHANGED = 'The connection changed.';
export const CHECK_BOARD = "Reconnect and check the board's settings.";

// A single-token verification and a later group read can disagree. Use the
// newest evidence for each member, including a failed read (now unknown).
export function currentSettings(s: SessionSnapshot, dialect: string): Record<string, SettingValue> {
  const board = { ...boardSettingsFrom(dialect, s.values).settings };
  for (const group of settingsReadGroups(dialect)) {
    const batch = s.values[group.token];
    for (const key of group.members) {
      const single = s.values[key];
      if (!single || (batch && batch.at > single.at)) continue;
      if (single.status === 0 && typeof single.value === 'number') board[key] = single.value;
      else if (key !== group.token) delete board[key];
    }
  }
  return board;
}

// Keep the synthetic namespace distinct even if a board reports a literal no-id@… id.
export function settingBoardId(id: string | null | undefined, epoch: number): string {
  if (!id) return `no-id@${epoch}`;
  return /^!*no-id@/.test(id) ? `!${id}` : id;
}

export function guardFailure(s: SessionSnapshot, guard: SettingGuard): string | null {
  const { identity, classification } = s;
  if (s.base === 'NOT_CONNECTED' || s.overlays.includes('LOST') || s.epoch !== guard.epoch ||
      !identity || settingBoardId(identity.id, s.epoch) !== guard.boardId || identity.fb !== guard.fb || (identity.fbs ?? null) !== guard.fbs) return LINK_CHANGED;
  const dialect = classification?.dialectId;
  if ((s.settingWrite?.id ?? 0) !== guard.writeId || !dialect) return CHECK_BOARD;
  const board = currentSettings(s, dialect);
  return valuesMatch(dialect, guard, board) ? null : CHECK_BOARD;
}

export function valuesMatch(dialect: string, guard: SettingGuard, board: Readonly<Record<string, SettingValue>>): boolean {
  return Object.entries(guard.expected).every(([key, value]) => sameSetting(dialect, key, board[key], value));
}
