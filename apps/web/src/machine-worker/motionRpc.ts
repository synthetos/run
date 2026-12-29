import { finite, plainKeys } from './plainKeys.ts';

/** Axes a motion command may name (SAFETY §4.5b). */
export const MOTION_AXES = ['x', 'y', 'z', 'a'] as const;
export type MotionAxis = (typeof MOTION_AXES)[number];

/**
 * Phase 2 motion commands (additive; owner 2026-11-02, SAFETY §4.5b). The worker hands each to the session,
 * which decides it through the allow-matrix and the motion preconditions; under a release without motion
 * every one is denied. `jogRelease`, `spindleOff` and `coolantOff` are stop-class and never gated.
 */
export type MotionCommand =
  | { readonly op: 'jog'; readonly owner?: 'workspace'; readonly holdId?: string; readonly axes: Readonly<Partial<Record<MotionAxis, 1 | -1>>>; readonly distanceMm: number | null; readonly feed: number }
  | { readonly op: 'jogRenew'; readonly owner: 'workspace'; readonly holdId: string }
  | { readonly op: 'jogRelease' | 'spindleOff' | 'coolantOff' | 'resume' | 'clearAlarm' | 'positionVerify' }
  | { readonly op: 'goToZero'; readonly axes: readonly MotionAxis[]; readonly safeZ: number }
  | { readonly op: 'setZero'; readonly axes: readonly MotionAxis[] }
  /** Amendment 2026-11-02: G28.2 homing, G28.3 set machine position, G92 / G92.1 temporary offset, G54..G59. */
  | { readonly op: 'home' | 'setPosition' | 'tempOffset'; readonly axes: readonly MotionAxis[] }
  | { readonly op: 'clearTempOffset' }
  | { readonly op: 'selectCoord'; readonly system: number }
  | { readonly op: 'spindleOn'; readonly direction: 'cw' | 'ccw'; readonly rpm: number }
  | { readonly op: 'coolantOn'; readonly which: 'mist' | 'flood' }
  /**
   * H91, OD-31: one typed G0..G4 line from the terminal, with the travel finding the user confirmed ("Move anyway")
   * and the answer to "Z is low. Raise Z first?". The session parses, checks and decides it again.
   */
  | { readonly op: 'typedMove'; readonly line: string; readonly travel: string | null; readonly lowZ: 'raise' | 'asTyped' | null }
  /** Probe Z (SAFETY §4.5c, H90): start the touch test with the owner's plan; start the probe after C39 (the session uses the plan it holds); and the steps around it. */
  | { readonly op: 'probeTouch'; readonly thicknessMm: number; readonly depthMm: number; readonly feed: number }
  | { readonly op: 'probeStart'; readonly confirm: true }
  | { readonly op: 'probeRetest' | 'probeCancel' | 'probePlateOff' };

function axisList(value: unknown): readonly MotionAxis[] | null {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length === 0 || value.length > MOTION_AXES.length) return null;
  const list: unknown[] = value;
  if (!list.every((a) => typeof a === 'string' && (MOTION_AXES as readonly string[]).includes(a)) || new Set(list).size !== list.length) return null;
  return Object.freeze([...(list as MotionAxis[])]);
}

/** A motion command, strictly: exactly its keys, known values, finite numbers. Ranges are the session's. */
export function parseMotionCommand(value: unknown): MotionCommand | null {
  const keys = plainKeys(value);
  if (keys === null) return null;
  const c = value as Record<string, unknown>;
  const op = c['op'];
  switch (op) {
    case 'jog': return jog(c, keys);
    case 'jogRenew': {
      const hold = holdIdentity(c);
      return keys === 'holdId,op,owner' && hold ? Object.freeze({ op, ...hold }) : null;
    }
    case 'jogRelease':
    case 'spindleOff':
    case 'coolantOff':
    case 'resume':
    case 'clearAlarm':
    case 'positionVerify':
    case 'clearTempOffset':
      return keys === 'op' ? Object.freeze({ op }) : null;
    default: return positionCommand(op, c, keys);
  }
}

function positionCommand(op: unknown, c: Record<string, unknown>, keys: string): MotionCommand | null {
  switch (op) {
    case 'home':
    case 'setPosition':
    case 'tempOffset': {
      const axes = axisList(c['axes']);
      return keys === 'axes,op' && axes !== null ? Object.freeze({ op, axes }) : null;
    }
    case 'selectCoord': return selectCoord(c, keys);
    case 'goToZero': return goToZero(c, keys);
    case 'setZero': {
      const axes = axisList(c['axes']);
      return keys === 'axes,op' && axes !== null ? Object.freeze({ op: 'setZero', axes }) : null;
    }
    default: return accessoryCommand(op, c, keys);
  }
}

function accessoryCommand(op: unknown, c: Record<string, unknown>, keys: string): MotionCommand | null {
  switch (op) {
    case 'spindleOn': return spindleOn(c, keys);
    case 'coolantOn': return coolantOn(c, keys);
    // H91: the line and the finding are bounded strings; the session's grammar decides the rest.
    case 'typedMove': return typedMove(c, keys);
    // Probe Z (SAFETY §4.5c): the plan is mm and mm/min; the session checks every limit.
    case 'probeTouch': return probeTouch(c, keys);
    case 'probeStart': return probeStart(c, keys);
    case 'probeRetest':
    case 'probeCancel':
    case 'probePlateOff':
      return keys === 'op' ? Object.freeze({ op }) : null;
    default:
      return null;
  }
}

function holdIdentity(c: Record<string, unknown>) {
  const holdId = c['holdId'];
  if (c['owner'] !== 'workspace' || typeof holdId !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(holdId)) return null;
  return { owner: 'workspace' as const, holdId };
}

function jog(c: Record<string, unknown>, keys: string): MotionCommand | null {
  const hold = c['distanceMm'] === null ? holdIdentity(c) : null;
  if (!finite(c['feed'])) return null;
  if (hold ? keys !== 'axes,distanceMm,feed,holdId,op,owner' : keys !== 'axes,distanceMm,feed,op' || !finite(c['distanceMm'])) return null;
  const axesKeys = plainKeys(c['axes']);
  if (axesKeys === null || axesKeys === '') return null;
  const axes = c['axes'] as Record<string, unknown>;
  const out: Partial<Record<MotionAxis, 1 | -1>> = {};
  for (const [k, d] of Object.entries(axes)) {
    if (!(MOTION_AXES as readonly string[]).includes(k) || (d !== 1 && d !== -1)) return null;
    out[k as MotionAxis] = d;
  }
  return Object.freeze({ op: 'jog', ...hold, axes: Object.freeze(out), distanceMm: c['distanceMm'] as number | null, feed: c['feed'] });
}

function selectCoord(c: Record<string, unknown>, keys: string): MotionCommand | null {
  if (keys !== 'op,system' || typeof c['system'] !== 'number' || !Number.isInteger(c['system']) || c['system'] < 1 || c['system'] > 6) return null;
  return Object.freeze({ op: 'selectCoord', system: c['system'] });
}

function goToZero(c: Record<string, unknown>, keys: string): MotionCommand | null {
  const axes = axisList(c['axes']);
  if (keys !== 'axes,op,safeZ' || axes === null || !finite(c['safeZ'])) return null;
  return Object.freeze({ op: 'goToZero', axes, safeZ: c['safeZ'] });
}

function spindleOn(c: Record<string, unknown>, keys: string): MotionCommand | null {
  if (keys !== 'direction,op,rpm' || (c['direction'] !== 'cw' && c['direction'] !== 'ccw') || !finite(c['rpm'])) return null;
  return Object.freeze({ op: 'spindleOn', direction: c['direction'], rpm: c['rpm'] });
}

function coolantOn(c: Record<string, unknown>, keys: string): MotionCommand | null {
  if (keys !== 'op,which' || (c['which'] !== 'mist' && c['which'] !== 'flood')) return null;
  return Object.freeze({ op: 'coolantOn', which: c['which'] });
}

function typedMove(c: Record<string, unknown>, keys: string): MotionCommand | null {
  const line = c['line'];
  const travel = c['travel'];
  const lowZ = c['lowZ'];
  if (keys !== 'line,lowZ,op,travel' || typeof line !== 'string' || line.length > 254) return null;
  if (travel !== null && (typeof travel !== 'string' || travel.length > 1000)) return null;
  if (lowZ !== null && lowZ !== 'raise' && lowZ !== 'asTyped') return null;
  return Object.freeze({ op: 'typedMove', line, travel, lowZ });
}

function probeTouch(c: Record<string, unknown>, keys: string): MotionCommand | null {
  if (keys !== 'depthMm,feed,op,thicknessMm' || !finite(c['thicknessMm']) || !finite(c['depthMm']) || !finite(c['feed'])) return null;
  return Object.freeze({ op: 'probeTouch', thicknessMm: c['thicknessMm'], depthMm: c['depthMm'], feed: c['feed'] });
}

function probeStart(c: Record<string, unknown>, keys: string): MotionCommand | null {
  return keys === 'confirm,op' && c['confirm'] === true ? Object.freeze({ op: 'probeStart', confirm: true }) : null;
}
