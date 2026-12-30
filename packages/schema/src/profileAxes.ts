import { settingsSchemaFor } from './settingsSchema.ts';
import type { TinyGDialectId } from './tables/types.ts';

/** Profile editor capabilities only. Motion is always decided by the worker.
 * names is in motor-map order: do not compact it when filtering an axis. */
export interface ProfileAxes {
  readonly tokens: {
    readonly mode: string;
    readonly map: string;
    readonly motor: Readonly<Record<'stepAngle' | 'microsteps' | 'travelPerRev', string>>;
    readonly axis: Readonly<Record<'maxVelocity' | 'maxFeed' | 'jerk', string>>;
    readonly home: Readonly<Record<'homingSearch' | 'homingLatch' | 'latchBackoff' | 'zeroBackoff' | 'minSwitch' | 'maxSwitch', string>>;
  };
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
  homing: ['x', 'y', 'z', 'a'],
  tokens: {
    mode: 'am', map: 'ma',
    motor: { stepAngle: 'sa', microsteps: 'mi', travelPerRev: 'tr' },
    axis: { maxVelocity: 'vm', maxFeed: 'fr', jerk: 'jm' },
    home: { homingSearch: 'sv', homingLatch: 'lv', latchBackoff: 'lb', zeroBackoff: 'zb', minSwitch: 'sn', maxSwitch: 'sx' },
  },
  movingModes: [1, 3],
  modes: ['Off', 'Standard', 'Inhibited', 'Radius'],
} as const;

export const PROFILE_AXIS_RULES = {
  'tinyg-en': tinyg,
  'tinyg-440': tinyg,
  'tinyg-449-stock': tinyg,
} as const satisfies Record<TinyGDialectId, Omit<ProfileAxes, 'motors'>>;

function lookup(dialect: string, fb?: number) {
  if (!Object.hasOwn(PROFILE_AXIS_RULES, dialect)) return null;
  const { settings, dialectId } = settingsSchemaFor(dialect, fb);
  return { data: PROFILE_AXIS_RULES[dialectId], keys: new Set(settings.keys()) };
}

type Lookup = (id: string, fb?: number) => { data: Omit<ProfileAxes, 'motors'>; keys: ReadonlySet<string> } | null;

export function profileAxes(dialect: string, fb?: number, resolve: Lookup = lookup): ProfileAxes | null {
  const entry = resolve(dialect, fb);
  if (!entry) return null;
  const { data, keys } = entry;
  const { mode, map } = data.tokens;
  return {
    ...data,
    controllable: data.controllable.filter(name => keys.has(name + mode)),
    motors: [...keys].filter(key => key.endsWith(map)).map(key => key.slice(0, -map.length)).filter(m => /^\d+$/.test(m)),
  };
}

export function axisOptions(data: ProfileAxes, settings: Readonly<Record<string, unknown>>) {
  return data.names.flatMap((name, index) => {
    const am = settings[name + data.tokens.mode];
    if (!data.controllable.includes(name) || typeof am !== 'number' || data.required.includes(name)) return [];
    const mode = data.modes[am];
    if (!mode) return [];
    const motors = data.motors.filter(m => settings[m + data.tokens.map] === index);
    return [{ name, mode, motors, homing: data.homing.includes(name), available: data.movingModes.includes(am) && motors.length > 0 }];
  });
}

