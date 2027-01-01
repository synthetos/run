/**
 * The board as data for the Board and Machines views: what each setting
 * means in plain words (read from the dialect's settings file,
 * settings/meta.ts), the TinyG v8 connector pins from the generated board
 * definition (RUN_PLAN rule 6: derived facts only, nothing invented), and the
 * pending settings changes kept in this browser (`board-draft.v1`).
 *
 * Nothing here reaches the board: changes are written only by the apply
 * pipeline (live/settingsApply.ts) after Review and apply and C5.
 */
import { BOARD_DEFINITIONS, type BoardConnector, type BoardDefinition, type SettingValue } from '@synthetos/schema';
import { pictureFor } from './views/board/picture/pictures.ts';
import { boardElectrical } from '@synthetos/wiring';
import { connected, type LiveView } from './model.ts';
import { carryOrigins } from './settings/axisOrigin.ts';
import { isObject, stored } from './storage.ts';

export { plainValue, settingMeta, type SettingMeta } from './settings/meta.ts';

export const AXIS_NAMES = ['X', 'Y', 'Z', 'A', 'B', 'C'] as const;
export const MOTORS = [1, 2, 3, 4] as const;

/** The settings of the last complete read (empty when none). */
export function settingsOf(view: LiveView | null): Readonly<Record<string, SettingValue>> {
  return view !== null && connected(view) ? view.readout.settings : {};
}

export function dialectOf(view: LiveView | null): string | null {
  return view?.readout.dialectId ?? null;
}

// ---------------------------------------------------------------- motors and axes

/** Steps per mm from step angle, microsteps and travel per revolution: 360 / sa × mi / tr. Null unless all three are positive. */
export function stepsPerUnit(sa: number | undefined, mi: number | undefined, tr: number | undefined): number | null {
  if (sa === undefined || mi === undefined || tr === undefined || !(sa > 0) || !(mi > 0) || !(tr > 0)) return null;
  return (360 / sa) * mi / tr;
}

/** The motor that drives an axis per the board's `ma` settings; else the factory order 1 X, 2 Y, 3 Z, 4 A, marked as assumed. */
export function motorFor(settings: Readonly<Record<string, SettingValue>>, axis: string): { readonly motor: number | null; readonly assumed: boolean } {
  const index = AXIS_NAMES.indexOf(axis.toUpperCase() as 'X');
  const read = MOTORS.filter((m) => settings[`${m}ma`] !== undefined);
  if (read.length > 0) {
    const m = MOTORS.find((x) => settings[`${x}ma`] === index);
    return { motor: m ?? null, assumed: false };
  }
  return { motor: index >= 0 && index < 4 ? index + 1 : null, assumed: true };
}

// ---------------------------------------------------------------- the draft

const isDraft = (v: unknown): v is Record<string, number> => isObject(v) && Object.values(v).every((x) => typeof x === 'number' && Number.isFinite(x));

/** Proposed settings, by token. Kept in this browser; never written to the board in this phase. */
export const draftStore = stored<Readonly<Record<string, number>>>('board-draft.v1', {}, isDraft);

// Provenance is descriptive only. A missing marker or a different value never implies a hand edit.
const hand = stored<Readonly<Record<string, number>>>('board-draft-hand.v1', {}, isDraft);
type DraftSource = 'stored' | 'hand';

export function draftSource(key: string, value: number): DraftSource {
  return draftStore.value.value[key] === value && hand.value.value[key] === value ? 'hand' : 'stored';
}

function forgetHand(keys: readonly string[]) {
  const next = { ...hand.value.value };
  for (const key of keys) delete next[key];
  hand.set(next);
}

export function replaceStoredDraft(values: Readonly<Record<string, number>>) {
  hand.set({});
  draftStore.set(values);
}

export function setDraft(key: string, value: number | null, source: DraftSource = 'stored'): void {
  forgetHand([key]);
  const next: Record<string, number> = { ...draftStore.value.value };
  if (value === null || !Number.isFinite(value)) delete next[key];
  else next[key] = value;
  carryOrigins(draftStore.value.value,next,[key]);
  draftStore.set(next);
  if (source === 'hand' && value !== null && next[key] === value) hand.set({ ...hand.value.value, [key]: value });
}

export function clearDraft(keys?: readonly string[]): void {
  if (keys === undefined) {
    replaceStoredDraft({});
    return;
  }
  const next: Record<string, number> = { ...draftStore.value.value };
  forgetHand(keys);
  for (const k of keys) delete next[k];
  carryOrigins(draftStore.value.value,next,keys);
  draftStore.set(next);
}

/** How a draft value compares with the board: same, changed, or the board value is not read. */
export function draftDiff(key: string, settings: Readonly<Record<string, SettingValue>>): 'none' | 'same' | 'changed' | 'unread' {
  const d = draftStore.value.value[key];
  if (d === undefined) return 'none';
  const b = settings[key];
  if (b === undefined) return 'unread';
  return typeof b === 'number' && Math.abs(b - d) < 1e-9 ? 'same' : 'changed';
}

// ---------------------------------------------------------------- the TinyG v8 board

/** The generated TinyG v8 definition (tinyg-v8@8), or null when the build carries none. */
export function tinygV8(): BoardDefinition | null {
  return BOARD_DEFINITIONS.find((b) => b.id === 'tinyg-v8@8') ?? null;
}

export type PinRole = 'input' | 'output' | 'ground' | 'logic-supply' | 'motor-supply' | 'motor';

export interface PinInfo {
  /** `J7.3`, or `M1.2` for a motor terminal (the board data names no motor connector). */
  readonly ref: string;
  readonly connector: string;
  readonly n: number;
  /** The board's own pin label (`Xmin`, `SpinDir`, `GND`). */
  readonly label: string;
  readonly role: PinRole;
  /** What the pin does, in plain words. */
  readonly function: string;
  readonly signal?: string;
  /** The microcontroller pin from the generated pin map. */
  readonly mcu?: string;
  /** Setting keys that decide or report what this pin does. */
  readonly keys: readonly string[];
  readonly note?: string;
  readonly src: string;
}

const SIDE: Readonly<Record<string, string>> = { min: 'minimum', max: 'maximum' };

function inputFunction(signal: string): { readonly text: string; readonly keys: readonly string[] } {
  const m = /^in\.limit-(min|max)-([xyza])$/.exec(signal);
  if (m === null) return { text: 'Switch input', keys: ['st'] };
  const [, side, axis] = m as unknown as [string, 'min' | 'max', string];
  return { text: `${axis.toUpperCase()} ${SIDE[side]} switch input`, keys: [`${axis}s${side === 'min' ? 'n' : 'x'}`, 'st'] };
}

/** What each output signal does, and the settings that decide or report it; their words come from the settings file. */
const OUTPUT_FUNCTION: Readonly<Record<string, { readonly text: string; readonly keys: readonly string[]; readonly note?: string }>> = {
  'out.spindleEnable': { text: 'Spindle enable output', keys: ['spep', 'spe'] },
  'out.spindleDirection': { text: 'Spindle direction output', keys: ['spdp', 'spc', 'spd'] },
  'out.spindlePwm': { text: 'Spindle speed output (PWM)', keys: ['p1frq', 'p1csl', 'p1csh', 'p1cpl', 'p1cph', 'sps', 'spph'] },
  'out.coolant': { text: 'Coolant output', keys: ['cof', 'com', 'coph'], note: 'Mist and flood share this one output.' },
};

/** Every connector pin of the TinyG v8, from the board definition, plus the four terminals of each motor output. */
export function v8Pins(board: BoardDefinition | null = tinygV8()): readonly PinInfo[] {
  if (board === null) return [];
  const mcu = new Map((board.pins ?? []).map((p) => [p.signal, p.mcu]));
  const supply = boardElectrical(board).supply;
  const out: PinInfo[] = [];
  for (const connector of board.connectors ?? []) {
    for (const pin of connector.pins) {
      const info = connectorPin(connector, pin, mcu, supply);
      if (info !== null) out.push(info);
    }
  }
  return out.concat(motorTerminals(board));
}

function connectorPin(c: BoardConnector, p: BoardConnector['pins'][number], mcu: ReadonlyMap<string, string>, supply: ReturnType<typeof boardElectrical>['supply']): PinInfo | null {
  const base = { ref: `${c.id}.${p.n}`, connector: c.id, n: p.n, label: p.label, src: c.src };
  if (p.signal?.startsWith('in.') === true) {
    const f = inputFunction(p.signal);
    return { ...base, role: 'input', function: f.text, signal: p.signal, ...(mcu.get(p.signal) === undefined ? {} : { mcu: mcu.get(p.signal) as string }), keys: f.keys };
  } else if (p.signal?.startsWith('out.') === true) {
    const f = OUTPUT_FUNCTION[p.signal] ?? { text: 'Output', keys: [] };
    return { ...base, role: 'output', function: f.text, signal: p.signal, ...(mcu.get(p.signal) === undefined ? {} : { mcu: mcu.get(p.signal) as string }), keys: f.keys, ...(f.note === undefined ? {} : { note: f.note }) };
  } else if (p.net === 'GND') {
    return { ...base, role: 'ground', function: 'Ground', keys: [] };
  } else if (p.net === '3V3') {
    return { ...base, role: 'logic-supply', function: '3.3 V from the board, for switches', keys: [], note: 'Signal pins on this connector are 3.3 V logic and not 5 V tolerant.' };
  } else if (p.net === 'VMOT') {
    return { ...base, role: 'motor-supply', function: 'Motor supply input (Vmot)', keys: [], ...(supply === undefined ? {} : { note: `${supply.min}–${supply.max} V DC, ${supply.recommend} V recommended. The board's logic runs from this supply.` }) };
  }
  return null;
}

function motorTerminals(board: BoardDefinition): PinInfo[] {
  const out: PinInfo[] = [];
  const driver = board.motors.driver?.value;
  for (const m of MOTORS) {
    for (let k = 1; k <= 4; k++) {
      out.push({
        ref: `M${m}.${k}`,
        connector: `M${m}`,
        n: k,
        label: `Motor ${m}, terminal ${k}`,
        role: 'motor',
        function: 'Stepper motor coil terminal',
        keys: ['ma', 'sa', 'tr', 'mi', 'po', 'pm'].map((s) => `${m}${s}`),
        note: `${driver === undefined ? 'The motor driver' : `Driven by its ${driver.replace(/, one per motor.*$/, '')}`}. ${pictureFor(board.id)?.motorNote ?? ''}`,
        src: board.motors.driver?.src ?? board.source.note,
      });
    }
  }
  return out;
}

export function pinByRef(ref: string, board: BoardDefinition | null = tinygV8()): PinInfo | null {
  return v8Pins(board).find((p) => p.ref === ref) ?? null;
}

/** The pin that drives the coolant output (its keys name `cof`), or null when the board data has none. */
export function coolantPinRef(): string | null {
  return v8Pins().find((p) => p.keys.includes('cof'))?.ref ?? null;
}

/** The connector pins of one connector id (J1, J6, J7, J8, M1..M4), in pin order. */
export function connectorPins(id: string, board: BoardDefinition | null = tinygV8()): readonly PinInfo[] {
  return v8Pins(board).filter((p) => p.connector === id).sort((a, b) => a.n - b.n);
}

export function connectorLabel(id: string, board: BoardDefinition | null = tinygV8()): string {
  const c = board?.connectors?.find((x) => x.id === id);
  if (c !== undefined) return `${c.id} ${c.label}`;
  return /^M\d$/.test(id) ? `Motor ${id.slice(1)}` : id;
}
