import { finite, plainKeys } from './plainKeys.ts';
import type { FlashSourceRequest } from './flashService.ts';

/**
 * The firmware update (SAFETY §4.8 as amended 2026-11-03; additive). The worker's flash service decides every one:
 * - `begin`: the image text and what it is (a signed release by hv/fb/file, a firmware backup of this board, or
 *   confirmed custom firmware), with the settings backup's tokens as the post-flash baseline;
 * - `backupsSaved`: the page stored the backups the worker posted (`flashBackups`), with the image backup's SHA-256;
 * - `cancel` (before the first page only), `recover` (the same image through the reset window), `reconnect`,
 *   `compare` (the live settings against the baseline), `switchCheckDone`, `dismiss`;
 * - `lock`: the page remembers an unfinished update of this board (a reload): the worker re-arms its lock.
 */
export type FlashCommand =
  | {
      readonly op: 'begin';
      readonly source: FlashSourceRequest;
      readonly hex: string;
      readonly sha256: string;
      readonly settingsBackup: 'saved' | 'unreadable';
      readonly backupAt?: string;
      readonly backupUnit?: number | null;
      readonly baseline: Readonly<Record<string, number | string>> | null;
      readonly recovery: boolean;
    }
  | { readonly op: 'bootloaderHardware'; readonly hv: number }
  | { readonly op: 'backupsSaved'; readonly sha256: string }
  | { readonly op: 'checkFlash' | 'cancel' | 'recover' | 'reconnect' | 'startFirmware' | 'compare' | 'restorePositionVerify' | 'switchCheckDone' | 'dismiss' }
  | { readonly op: 'lock'; readonly boardId: string; readonly baseline: Readonly<Record<string, number | string>> };

/** Largest `.hex` text, and most baseline tokens, the window may send. */
export const MAX_HEX_TEXT = 2 * 1024 * 1024;
export const MAX_BASELINE_TOKENS = 1000;

/** Longest board id the window may name as the selected machine's. */
export const MAX_BOARD_ID_LENGTH = 64;

function parseBaseline(value: unknown): Readonly<Record<string, number | string>> | null {
  if (plainKeys(value) === null) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_BASELINE_TOKENS) return null;
  const out: Record<string, number | string> = {};
  for (const [k, v] of entries) {
    if (!/^[a-z0-9_]{1,8}$/.test(k)) return null;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) return null;
      out[k] = v;
    } else if (typeof v === 'string' && v.length <= 64) out[k] = v;
    else return null;
  }
  return Object.freeze(out);
}

function parseFlashSource(value: unknown): FlashSourceRequest | null {
  const keys = plainKeys(value);
  if (keys === null) return null;
  const c = value as Record<string, unknown>;
  switch (c['kind']) {
    case 'release': return releaseSource(c, keys);
    case 'backup': return backupSource(c, keys);
    case 'custom': return customSource(c, keys);
    default:
      return null;
  }
}

/** A flash command, strictly. The flash service and the flasher decide the rest. */
export function parseFlashCommand(value: unknown): FlashCommand | null {
  const keys = plainKeys(value);
  if (keys === null) return null;
  const c = value as Record<string, unknown>;
  switch (c['op']) {
    case 'begin': return begin(c, keys);
    case 'bootloaderHardware': return hardware(c, keys);
    case 'backupsSaved': return backupsSaved(c, keys);
    case 'lock': return lock(c, keys);
    default: return simpleCommand(c['op'], keys);
  }
}

function releaseSource(c: Record<string, unknown>, keys: string): FlashSourceRequest | null {
  if (keys !== 'fb,file,hv,kind' || !finite(c['hv']) || !finite(c['fb']) || typeof c['file'] !== 'string' || c['file'].length === 0 || c['file'].length > 100) return null;
  return Object.freeze({ kind: 'release', hv: c['hv'], fb: c['fb'], file: c['file'] });
}

function backupSource(c: Record<string, unknown>, keys: string): FlashSourceRequest | null {
  if (keys !== 'boardId,fb,kind' || typeof c['boardId'] !== 'string' || c['boardId'].length === 0 || c['boardId'].length > MAX_BOARD_ID_LENGTH || (c['fb'] !== null && !finite(c['fb']))) return null;
  return Object.freeze({ kind: 'backup', boardId: c['boardId'], fb: c['fb'] as number | null });
}

function customSource(c: Record<string, unknown>, keys: string): FlashSourceRequest | null {
  if (keys !== 'confirmed,kind,name' || typeof c['name'] !== 'string' || c['name'].length === 0 || c['name'].length > 200 || typeof c['confirmed'] !== 'boolean') return null;
  return Object.freeze({ kind: 'custom', name: c['name'], confirmed: c['confirmed'] });
}

function backupMetadata(c: Record<string, unknown>, keys: string) {
  const shape = 'baseline,hex,op,recovery,settingsBackup,sha256,source';
  if (keys === shape) return {};
  if (keys !== 'backupAt,backupUnit,' + shape) return null;
  const backupAt = c['backupAt'], backupUnit = c['backupUnit'];
  if (typeof backupAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(backupAt)) return null;
  if (backupUnit !== 0 && backupUnit !== 1 && backupUnit !== null) return null;
  return { backupAt, backupUnit };
}

function begin(c: Record<string, unknown>, keys: string): FlashCommand | null {
  const backup = backupMetadata(c, keys);
  if (!backup) return null;
  const source = parseFlashSource(c['source']);
  const baseline = c['baseline'] === null ? null : parseBaseline(c['baseline']);
  if (source === null || (c['baseline'] !== null && baseline === null)) return null;
  if (typeof c['hex'] !== 'string' || c['hex'].length === 0 || c['hex'].length > MAX_HEX_TEXT) return null;
  if (typeof c['sha256'] !== 'string' || !/^[0-9a-f]{64}$/.test(c['sha256'])) return null;
  if (c['settingsBackup'] !== 'saved' && c['settingsBackup'] !== 'unreadable') return null;
  if (typeof c['recovery'] !== 'boolean') return null;
  return Object.freeze({ op: 'begin', ...backup, source, hex: c['hex'], sha256: c['sha256'], settingsBackup: c['settingsBackup'], baseline, recovery: c['recovery'] });
}

function hardware(c: Record<string, unknown>, keys: string): FlashCommand | null {
  return keys === 'hv,op' && typeof c['hv'] === 'number' && Number.isInteger(c['hv']) && c['hv'] > 0 ? Object.freeze({ op: 'bootloaderHardware', hv: c['hv'] }) : null;
}

function backupsSaved(c: Record<string, unknown>, keys: string): FlashCommand | null {
  if (keys !== 'op,sha256' || typeof c['sha256'] !== 'string' || !/^[0-9a-f]{64}$/.test(c['sha256'])) return null;
  return Object.freeze({ op: 'backupsSaved', sha256: c['sha256'] });
}

function lock(c: Record<string, unknown>, keys: string): FlashCommand | null {
  const baseline = parseBaseline(c['baseline']);
  if (keys !== 'baseline,boardId,op' || typeof c['boardId'] !== 'string' || c['boardId'].length === 0 || c['boardId'].length > MAX_BOARD_ID_LENGTH || baseline === null) return null;
  return Object.freeze({ op: 'lock', boardId: c['boardId'], baseline });
}

function simpleCommand(op: unknown, keys: string): FlashCommand | null {
  switch (op) {
    case 'checkFlash':
    case 'cancel':
    case 'recover':
    case 'reconnect':
    case 'startFirmware':
    case 'compare':
    case 'restorePositionVerify':
    case 'switchCheckDone':
    case 'dismiss':
      return keys === 'op' ? Object.freeze({ op }) : null;
    default: return null;
  }
}
