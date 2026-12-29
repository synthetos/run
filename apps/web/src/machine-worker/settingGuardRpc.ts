import type { SettingGuard } from './settingGuard.ts';
import { finite, plainKeys } from './plainKeys.ts';

export function parseSettingGuard(raw: unknown, key: string): SettingGuard | null {
  if (plainKeys(raw) !== 'boardId,epoch,expected,fb,fbs,writeId') return null;
  const { boardId, epoch, expected, fb, fbs, writeId } = raw as Record<string, unknown>;
  if (typeof boardId !== 'string' || !boardId || !finite(epoch) || !Number.isSafeInteger(epoch) || !finite(fb)) return null;
  if (!finite(writeId) || !Number.isSafeInteger(writeId)) return null;
  if (fbs !== null && typeof fbs !== 'string') return null;
  if (plainKeys(expected) === null || !Object.hasOwn(expected as object, key)) return null;
  const entries = Object.entries(expected as Record<string, unknown>);
  if (!entries.every(([token, value]) => /^[a-z0-9_]{1,16}$/.test(token) && finite(value))) return null;
  return Object.freeze({ boardId, epoch, fb, fbs, writeId, expected: Object.freeze({ ...expected as Record<string, number> }) });
}
