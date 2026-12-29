import { MAX_BOARD_ID_LENGTH } from './flashRpc.ts';
import type { SettingGuard } from './settingGuard.ts';
import { finite, plainKeys } from './plainKeys.ts';

export const MAX_READ_TOKENS = 32;

export function parseSettingGuard(raw: unknown, key: string): SettingGuard | null {
  if (plainKeys(raw) !== 'boardId,epoch,expected,fb,fbs,writeId') return null;
  const { boardId, epoch, expected, fb, fbs, writeId } = raw as Record<string, unknown>;
  if (!validId(boardId) || !finite(epoch) || !Number.isSafeInteger(epoch) || !finite(fb)) return null;
  if (!finite(writeId) || !Number.isSafeInteger(writeId)) return null;
  if (fbs !== null && typeof fbs !== 'string') return null;
  if (plainKeys(expected) === null || !Object.hasOwn(expected as object, key)) return null;
  const entries = Object.entries(expected as Record<string, unknown>);
  if (entries.length > MAX_READ_TOKENS || !entries.every(([token, value]) => /^[a-z0-9_]{1,16}$/.test(token) && finite(value))) return null;
  return Object.freeze({ boardId, epoch, fb, fbs, writeId, expected: Object.freeze({ ...expected as Record<string, number> }) });
}

function validId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= MAX_BOARD_ID_LENGTH;
}
