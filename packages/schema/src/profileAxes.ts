import { HOMING_AXES } from './homing.ts';
import { settingsSchemaFor } from './settingsSchema.ts';
import type { TinyGDialectId } from './tables/types.ts';

/** Profile editor capabilities only. Motion is always decided by the worker.
 * names is in motor-map order: do not compact it when filtering an axis. */
export interface ProfileAxes {
  readonly names: readonly string[];
  readonly required: readonly string[];
  readonly controllable: readonly string[];
  readonly homing: readonly string[];
  readonly motors: readonly string[];
  readonly modes: readonly string[];
  readonly movingModes: readonly number[];
}

const tinyg = {
  names: ['x', 'y', 'z', 'a', 'b', 'c'],
  required: ['x', 'y', 'z'],
  controllable: ['x', 'y', 'z', 'a'],
  homing: HOMING_AXES,
  movingModes: [1, 3],
  modes: ['Off', 'Standard', 'Inhibited', 'Radius'],
} as const;

export const PROFILE_AXIS_RULES = {
  'tinyg-en': tinyg,
  'tinyg-440': tinyg,
  'tinyg-449-stock': tinyg,
} as const satisfies Record<TinyGDialectId, Omit<ProfileAxes, 'motors'>>;

export function profileAxes(dialect: string, fb?: number): ProfileAxes | null {
  if (!Object.hasOwn(PROFILE_AXIS_RULES, dialect)) return null;
  const { settings, dialectId } = settingsSchemaFor(dialect, fb);
  const data = PROFILE_AXIS_RULES[dialectId];
  return {
    ...data,
    controllable: data.controllable.filter(name => settings.has(name + 'am')),
    motors: [...settings.keys()].filter(key => /^\d+ma$/.test(key)).map(key => key.slice(0, -2)),
  };
}

export function axisOptions(data: ProfileAxes, settings: Readonly<Record<string, unknown>>) {
  return data.names.flatMap((name, index) => {
    const am = settings[name + 'am'];
    if (!data.controllable.includes(name) || typeof am !== 'number' || data.required.includes(name)) return [];
    const mode = data.modes[am];
    if (!mode) return [];
    const motors = data.motors.filter(m => settings[m + 'ma'] === index);
    return [{ name, mode, motors, homing: data.homing.includes(name), available: data.movingModes.includes(am) && motors.length > 0 }];
  });
}

