import type { SettingValue } from '@synthetos/schema';
import { motorFor, plainValue, settingMeta, stepsPerUnit } from '../boardFacts.ts';
import type { AxisProfile, MachineProfile } from '../library.ts';
import { num } from '../status.ts';

export type AxisId = 'x' | 'y' | 'z' | 'a';
export type Settings = Readonly<Record<string, SettingValue>>;

export interface MappingRow {
  readonly id: string;
  readonly label: string;
  /** The TinyG key(s) the field maps to, as shown. */
  readonly keyText: string;
  /** The key a draft would write (null for derived rows). */
  readonly key: string | null;
  readonly unit: string;
  readonly profile: number | undefined;
  readonly board: number | undefined;
  readonly boardText: string;
  readonly field: keyof AxisProfile | 'travel' | null;
  readonly derived?: boolean;
  readonly options?: readonly { readonly value: number; readonly label: string }[];
}

export const nOf = (s: Settings, k: string): number | undefined => (typeof s[k] === 'number' ? (s[k] as number) : undefined);

function stepsRow(ax: AxisProfile, settings: Settings, mk: (field: string) => string): MappingRow {
  const pSteps = stepsPerUnit(ax.stepAngle ?? nOf(settings, mk('sa')), ax.microsteps ?? nOf(settings, mk('mi')), ax.travelPerRev ?? nOf(settings, mk('tr')));
  const bSteps = stepsPerUnit(nOf(settings, mk('sa')), nOf(settings, mk('mi')), nOf(settings, mk('tr')));
  return { id: 'steps', label: 'Steps per mm', keyText: 'from sa, mi, tr', key: null, unit: '', profile: ax.stepAngle === undefined && ax.microsteps === undefined && ax.travelPerRev === undefined ? undefined : (pSteps ?? undefined), board: bSteps ?? undefined, boardText: bSteps === null ? 'Not read' : num(bSteps, 3), field: null, derived: true };
}

/** The profile fields of one axis, each with the TinyG key it maps to and the board's value (pure, for the tests). */
export function mappingRows(profile: MachineProfile, axis: AxisId, settings: Settings, dialect: string | null): readonly MappingRow[] {
  const ax: AxisProfile = profile.axes?.[axis] ?? {};
  const { motor, assumed } = motorFor(settings, axis);
  const mk = (f: string): string => (motor === null ? `?${f}` : `${motor}${f}`);
  const row = (id: keyof AxisProfile, label: string, key: string): MappingRow => {
    const m = settingMeta(key, dialect);
    const b = nOf(settings, key);
    return { id, label, keyText: key, key: key.startsWith('?') ? null : key, unit: m.unit, profile: ax[id], board: b, boardText: plainValue(key, settings[key], dialect) ?? 'Not read', field: id, ...(m.values === null ? {} : { options: m.values }) };
  };
  const tn = nOf(settings, `${axis}tn`);
  const tm = nOf(settings, `${axis}tm`);
  const span = tn !== undefined && tm !== undefined ? Math.abs(tm - tn) : undefined;
  const travel = axis === 'a' ? undefined : profile.travel[axis];
  const rows: MappingRow[] = [];
  if (axis !== 'a') rows.push({ id: 'travel', label: 'Travel', keyText: `${axis}tm − ${axis}tn`, key: null, unit: 'mm', profile: travel, board: span, boardText: span === undefined ? 'Not read' : `${num(span, 1)} mm`, field: 'travel' });
  rows.push(row('stepAngle', 'Step angle', mk('sa')), row('microsteps', 'Microsteps', mk('mi')), row('travelPerRev', 'Travel per revolution', mk('tr')));
  rows.push(stepsRow(ax, settings, mk));
  rows.push(
    row('maxVelocity', 'Max velocity (rapids)', `${axis}vm`),
    row('maxFeed', 'Max feed', `${axis}fr`),
    row('jerk', 'Jerk', `${axis}jm`),
    row('homingSearch', 'Homing search velocity', `${axis}sv`),
    row('homingLatch', 'Homing latch velocity', `${axis}lv`),
    row('latchBackoff', 'Latch backoff', `${axis}lb`),
    row('zeroBackoff', 'Zero backoff', `${axis}zb`),
    row('minSwitch', 'Min switch', `${axis}sn`),
    row('maxSwitch', 'Max switch', `${axis}sx`),
  );
  return assumed ? rows.map((r) => (r.keyText.startsWith(String(motor)) ? { ...r, keyText: `${r.keyText} (motor ${motor} assumed)` } : r)) : rows;
}

export type Diff = 'same' | 'differs' | 'unset' | 'unread';

export function rowDiff(r: MappingRow): Diff {
  if (r.profile === undefined) return 'unset';
  if (r.board === undefined) return 'unread';
  return Math.abs(r.profile - r.board) <= Math.max(1e-6, Math.abs(r.board) * 1e-6) ? 'same' : 'differs';
}
