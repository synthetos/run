/**
 * Pending settings changes (SAFETY §4.6, amendment 2026-11-02): the edits a
 * user made in the Board and Machines views, kept in this browser (the
 * `board-draft.v1` store), compared with the board, and the gate that decides
 * whether the settings controls are enabled.
 *
 * The controls are enabled only when the settings-write phase switch is on
 * for this worker's origin, the board is approved (not READ_ONLY),
 * no overlay but NEEDS_REVIEW is active, the board is identified and read,
 * and it reports itself idle with nothing moving or held. The machine
 * session checks all of this again, with fresh polled reads, before every
 * single write: this gate only keeps the controls honest.
 */
import { dialectById } from '@synthetos/protocol';
import { probeBusy } from '../operationState.ts';
import { currentSettings } from '../../machine-worker/settingGuard.ts';
import { connectHint } from '../../live/account.ts';
import { boardSettingsFrom, isForbiddenKey, planSettingsWrite, settingsSchemaFor, type SettingsPlan } from '@synthetos/schema';
import { connected, type LiveView } from '../model.ts';
import { unknownApplies } from '../homing.ts';
import { draftSource, draftStore } from '../boardFacts.ts';
import { unconfirmedMotion } from '../../report/notice.ts';

export const SETTINGS_WRITES_UNAVAILABLE = 'Changing settings is not turned on for this origin.';
export const INCHES_BLOCKED = 'Set the board to millimetres (G21) to change lengths.';

/** True when `key` can be edited on this dialect: a reviewed overlay entry and not a forbidden write. */
export function writableKey(key: string, dialect: string | null): boolean {
  if (dialect === null) return false;
  try {
    const schema = settingsSchemaFor(dialect);
    if (schema.mode !== 'writable' || isForbiddenKey(schema.forbidden, key)) return false;
    return schema.settings.get(key)?.overlay !== undefined;
  } catch {
    return false;
  }
}

const OVERLAY_WORDS: Readonly<Record<string, string>> = {
  FAULT: 'A fault is latched. Settings stay locked until it is cleared.',
  LOST: 'The connection was lost. Reconnect to change settings.',
  ORPHANED_MOTION: 'The board has motion left from a previous session. Stop it first; settings stay locked.',
  UNKNOWN: 'The last session ended without a clean disconnect, so the machine state is not trusted. Settings stay locked for this connection; disconnect and connect again.',
  STALE: 'The board has stopped answering. Settings stay locked until it answers again.',
};

/** Why the settings controls are disabled now, in plain words, or null when they may be used. */
export function settingsWriteBlocked(view: LiveView | null): string | null {
  const m = view?.message ?? null;
  if (view === null || m === null || !connected(view)) return connectHint('Connect a board to change its settings.');
  if (m.settingsWrites !== true) return SETTINGS_WRITES_UNAVAILABLE;
  if (unknownApplies(view) && m.snapshot.classification?.dialectId !== null) return 'Open Job and answer the position question.';
  const refusal = boardRefusal(m.snapshot) ?? probeBusy(m.snapshot);
  if (refusal !== null) return refusal;
  if (view.readout.phase.kind === 'reading') return 'Wait for the settings read to finish.';
  if (Object.keys(view.readout.settings).length === 0) return 'Wait for the settings read to finish.';
  return null;
}

function boardRefusal(s: NonNullable<LiveView['message']>['snapshot']): string | null {
  for (const o of ['LOST', 'FAULT', 'ORPHANED_MOTION', 'UNKNOWN', 'STALE'] as const) if (s.overlays.includes(o)) {
    if (o === 'ORPHANED_MOTION') return unconfirmedMotion(s) ?? OVERLAY_WORDS[o] as string;
    return OVERLAY_WORDS[o] as string;
  }
  if (s.classification === null || s.base === 'IDENTIFYING' || s.base === 'READING') return 'Wait until the board is identified and read.';
  if (s.base === 'BLOCKED') return 'This board is not the machine you selected.';
  if (s.overlays.includes('READ_ONLY') || s.classification.mode !== 'full') return 'This board is read-only here: its firmware build is not approved for changes.';
  // Writes happen in millimetres only (SAFETY §4.6 step 5, H60); the session refuses them under G20 too.
  if (s.live.unit === 0) return INCHES_BLOCKED;
  return notIdle(s);
}

function classRefusal(s: NonNullable<LiveView['message']>['snapshot']): string | null {
  if (s.job && !['done', 'failed', 'stopped'].includes(s.job.phase)) return 'Settings are written only while idle with no job loaded or armed.';
  const { machineClass: cls, stat, hold, vel } = s.live;
  if (cls === undefined || cls === 'idle' || cls === 'end') return null;
  // SAFETY H14: on EN only, a cycle ending without M30 is stat 3 with no hold.
  // The worker independently polls all four fields immediately before writing.
  if (cls === 'programStop' && stat === 3 && s.classification?.dialectId === 'tinyg-en'
    && hold === 0 && vel === 0 && s.live.qr === dialectById('tinyg-en')!.limits.plannerBlocks) return null;
  return 'Settings are changed only while the machine is idle.';
}

/** Why the machine is not idle, or null when it is idle with nothing moving or held. */
function notIdle(s: NonNullable<LiveView['message']>['snapshot']): string | null {
  if (s.base !== 'CONNECTED_UNKNOWN' && s.base !== 'IDLE_UNHOMED' && s.base !== 'IDLE_HOMED') return 'Settings are changed only while the machine is idle.';
  if (s.motion !== null && s.motion !== undefined) return 'A move is in progress. Settings are changed only while the machine is idle.';
  const state = classRefusal(s);
  if (state) return state;
  if (s.live.vel !== undefined && s.live.vel !== 0) return 'The machine is moving. Settings are changed only while it is idle.';
  if (s.live.hold !== undefined && s.live.hold !== 0) return 'The machine is holding. Settings are changed only while it is idle.';
  return null;
}

/** The pending changes as a screened, ordered plan against the board's last read. */
export function pendingPlan(view: LiveView | null): SettingsPlan | null {
  const dialect = view?.readout.dialectId ?? null;
  const drafts = draftStore.value.value;
  if (dialect === null || Object.keys(drafts).length === 0) return null;
  const settings = { ...view?.readout.settings };
  const snapshot = view?.message?.snapshot;
  const missing = Object.keys(drafts).filter(key => settings[key] === undefined);
  if (snapshot && missing.length) {
    const latest = currentSettings(snapshot, dialect);
    const groups = boardSettingsFrom(dialect, snapshot.values).settings;
    for (const key of missing) {
      const value = latest[key];
      if (typeof value === 'number' && groups[key] === value) settings[key] = value;
    }
  }
  return planSettingsWrite(
    dialect,
    Object.entries(drafts).map(([key, value]) => ({ key, value, hand: draftSource(key, value) === 'hand' })),
    settings,
  );
}
