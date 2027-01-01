/**
 * The offset reads side by side, in mm: the total (`ofs`) and its parts, the saved offset of the board's system and the
 * G92. `g92` and `g54`..`g59` are printed in the current units, `ofs` always in mm (@cite EN config_app.c:430-435
 * `_fic`, config.h:275 F_CONVERT), so the parts are converted with the units read beside them. Pure.
 */
import { offsetAddsUp } from '@synthetos/schema';
import type { LiveState } from './session/liveState.ts';
import type { ReadValue } from './session/readTypes.ts';

const XYZ = ['x', 'y', 'z'] as const;
export const MM_PER_INCH = 25.4;

export type Xyz = Readonly<Record<'x' | 'y' | 'z', number>>;
export interface OffsetState { readonly values: Readonly<Record<string, ReadValue>>; readonly live: LiveState }

export function readXyz(s: OffsetState, token: string): Xyz | null {
  const r = s.values[token];
  if (r === undefined || r.status !== 0 || typeof r.value !== 'object' || r.value === null || Array.isArray(r.value)) return null;
  const v = r.value as Record<string, unknown>;
  const out: Partial<Record<'x' | 'y' | 'z', number>> = {};
  for (const a of XYZ) {
    const n = v[a];
    if (typeof n !== 'number' || !Number.isFinite(n)) return null;
    out[a] = n;
  }
  return out as Xyz;
}

export function readNumber(s: OffsetState, token: string): number | undefined {
  const r = s.values[token];
  return r !== undefined && r.status === 0 && typeof r.value === 'number' ? r.value : undefined;
}

/** The saved offset of coordinate system `coor` (1 = G54 .. 6 = G59) as read, or null (G53, unknown, not read). */
export function savedOffset(s: OffsetState, coor: number | undefined): Xyz | null {
  return coor !== undefined && coor >= 1 && coor <= 6 ? readXyz(s, `g${String(53 + coor)}`) : null;
}

const scaled = (v: Xyz, k: number): Xyz => ({ x: v.x * k, y: v.y * k, z: v.z * k });

/** The reads beside `ofs`, mm: the G92 and the saved offset of the system read with it. Null without all of them. */
export function offsetParts(s: OffsetState): { readonly saved: Xyz; readonly g92: Xyz; readonly addsUp: boolean } | null {
  const ofs = readXyz(s, 'ofs');
  const g92 = readXyz(s, 'g92');
  const saved = savedOffset(s, readNumber(s, 'coor'));
  if (ofs === null || g92 === null || saved === null) return null;
  const inInches = (readNumber(s, 'unit') ?? s.live.unit) === 0;
  const mm = [saved, g92].map((v) => scaled(v, inInches ? MM_PER_INCH : 1)) as [Xyz, Xyz];
  return { saved: mm[0], g92: mm[1], addsUp: offsetAddsUp(ofs, mm, inInches) };
}

/** `ofs` is an old one, or holds a tool length: it is no total of what is in force. */
export function totalOffsetOld(s: OffsetState): boolean {
  return offsetParts(s)?.addsUp === false;
}
