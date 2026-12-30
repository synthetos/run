import { MAX_BOARD_ID_LENGTH } from './flashRpc.ts';
import type { SettingGuard } from './settingGuard.ts';
import { finite, plainKeys } from './plainKeys.ts';

export const MAX_READ_TOKENS = 32;

function parseGuardShape(raw: unknown): boolean | null {
  const shape = plainKeys(raw);
  const notFitted = shape === 'boardId,epoch,expected,fb,fbs,notFitted,writeId' && (raw as Record<string, unknown>)['notFitted'] === true;
  if (!notFitted && shape !== 'boardId,epoch,expected,fb,fbs,writeId') return null;
  return notFitted;
}

export function parseSettingGuard(raw: unknown, key: string): SettingGuard | null {
  const notFitted = parseGuardShape(raw);
  if (notFitted === null) return null;
  const { boardId, epoch, expected, fb, fbs, writeId } = raw as Record<string, unknown>;
  if (!validId(boardId) || !integer(epoch) || !finite(fb)) return null;
  if (!integer(writeId)) return null;
  if (fbs !== null && typeof fbs !== 'string') return null;
  if (plainKeys(expected) === null || !Object.hasOwn(expected as object, key)) return null;
  const entries = Object.entries(expected as Record<string, unknown>);
  if (entries.length > MAX_READ_TOKENS || !entries.every(([token, value]) => /^[a-z0-9_]{1,16}$/.test(token) && finite(value))) return null;
  if (notFitted && !singleHomeMode(entries)) return null;
  return Object.freeze({ ...(notFitted ? { notFitted: true as const } : {}), boardId, epoch, fb, fbs, writeId, expected: Object.freeze({ ...expected as Record<string, number> }) });
}

function validId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= MAX_BOARD_ID_LENGTH;
}

function singleHomeMode(entries: [string, unknown][]): boolean {
  return entries.length === 1 && entries[0]?.[1] === 1;
}

function integer(n: unknown): n is number {
  return finite(n) && Number.isSafeInteger(n);
}
