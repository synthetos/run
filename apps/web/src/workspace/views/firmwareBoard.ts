/**
 * Which board the Firmware tab describes under "On this board", and in what words.
 *
 * The machine session closes while a firmware update runs (the port is in bootloader role), so the live identity is
 * gone exactly when the user watches the update. The tab then shows the board as the session last read it, from the
 * flash view, never "not connected" (owner, bench 2, 2026-11-09):
 * - connected and identified: the live identity;
 * - an update running: "Updating 3Y2462-WWR: 450.02 → 450.02 (GitHub release)";
 * - an update done: say "Updated" only after the board confirms the version;
 * - an update stopped: the board as last read, and that the update stopped;
 * - otherwise: not connected.
 */
import { connectHint } from '../../live/account.ts';
import type { FlashView } from '../../machine-worker/flashService.ts';

export interface LiveIdentity {
  readonly id?: unknown;
  readonly hv?: unknown;
  readonly fb?: unknown;
}

export interface ShownBoard {
  readonly kind: 'live' | 'updating' | 'updated' | 'stopped' | 'none';
  /** The heading after "On this board". */
  readonly heading: string;
  /** The line under it. */
  readonly detail: string;
  /** The firmware build to compare releases with, the hardware version to list them for, the board id. */
  readonly fb: number | null;
  readonly hv: number | null;
  readonly id: string | null;
}

/** Why a connected board cannot be updated yet from what it reported, or null. The tab and the open page share it. */
export function identifyBlocked(classification: { readonly dialectId: string | null } | null): string | null {
  if (classification === null) return 'Wait until the board is identified.';
  if (classification.dialectId === null) return 'This board was not identified as a TinyG. Use recovery if it has no working firmware.';
  return null;
}

/** A board found in its bootloader whose hardware version is known: the release offer installs onto it. */
export function knownBootloader(flash: FlashView | null | undefined): boolean {
  return flash?.bootloader !== undefined && flash.board?.hv !== null && flash.board?.hv !== undefined;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

/** "450.02", or "unknown". */
export function fbWords(fb: number | null): string {
  return fb === null ? 'unknown' : fb.toFixed(2);
}

const SOURCE: Record<FlashView['source'], string> = { release: 'GitHub release', backup: 'firmware backup', custom: 'unsigned custom firmware' };

function targetWords(flash: FlashView): string {
  return `${flash.target.fb === null ? 'the chosen image' : fbWords(flash.target.fb)} (${SOURCE[flash.source]})`;
}

function hardware(hv: number | null, id: string | null, text: (s: string) => string): string {
  return `Hardware version ${hv === null ? 'unknown' : text(String(hv))}${id === null ? '' : ` · board ${text(id)}`}`;
}

/**
 * `on`: the session is connected; `live`: its identity; `flash`: the worker's flash view; `text`: how board-supplied
 * strings are made safe to show (boardText).
 */
export function shownBoard(on: boolean, live: LiveIdentity | null, flash: FlashView | null, text: (s: string) => string): ShownBoard {
  if (on && live !== null) return liveBoard(live, text);
  const board = flash?.board ?? null;
  if (flash === null || board === null) {
    return { kind: 'none', heading: 'Firmware not read', detail: connectHint('Connect a board to read its firmware version.'), fb: null, hv: null, id: null };
  }
  const id = board.id;
  const who = id === null ? 'the board' : text(id);
  const base = { fb: board.fb, hv: board.hv, id };
  if (flash.phase === 'done') return completedBoard(flash, base, who);
  if (flash.phase === 'failed') {
    return { ...base, kind: 'stopped', heading: `Firmware ${fbWords(board.fb)} (last read)`, detail: `The update of ${who} stopped. ${hardware(board.hv, id, text)}` };
  }
  return { ...base, kind: 'updating', heading: `Updating ${who}: ${fbWords(board.fb)} → ${targetWords(flash)}`, detail: `${hardware(board.hv, id, text)} · as read before the update` };
}

function liveBoard(live: LiveIdentity, text: (s: string) => string): ShownBoard {
  const fb = num(live.fb);
  const hv = num(live.hv);
  const id = str(live.id);
  return { kind: 'live', heading: fb === null ? 'Firmware not read' : `Firmware ${fbWords(fb)}`, detail: hardware(hv, id, text), fb, hv, id };
}

function completedBoard(flash: FlashView, base: Pick<ShownBoard, 'id' | 'fb' | 'hv'>, who: string): ShownBoard {
  const reported = flash.versionCheck?.reported ?? null;
  return {
    ...base,
    kind: flash.versionCheck === null ? 'updating' : flash.versionCheck.ok ? 'updated' : 'stopped',
    heading: !flash.versionCheck?.ok ? `Firmware ${fbWords(reported ?? base.fb)} (last read)` : `Updated ${who}: ${fbWords(base.fb)} → ${targetWords(flash)}`,
    detail: reported !== null ? `The board reports ${fbWords(reported)}.` : flash.message === null ? 'Reading the board again…' : 'Not read back yet: Reconnect to read the board.',
    fb: reported ?? base.fb,
  };
}
