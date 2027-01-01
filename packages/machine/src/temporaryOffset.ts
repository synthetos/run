/**
 * The temporary offset (G92) the board applies now, estimated from what it reports (display only: the
 * "G92 offset active" hint next to the live position).
 *
 * The board's whole work offset is machine minus work position: `pos` is `mpo` less the G5x, G92 and tool
 * offsets of the block running, in the board's units (@cite EN canonical_machine.c:389-407; ofs :2732,
 * always mm). Its parts were read at connect, at job preparation and after each offset change run makes,
 * but a job's own G92, G10, G54..G59 or M30 changes them without a read. So the G92 now is the G92 read
 * plus whatever the whole offset moved by since `ofs` was read, less the saved offset of a coordinate
 * system the job selected since. A job's G10 or G43.1 cannot be told from a G92 this way (both are rare in
 * CAM files); the estimate then names a G92 that is really one of them.
 *
 * After a job `ofs` can be that job's, with no G92 in force (schema offsetAddsUp). While it does not add up it is left
 * out: at rest the G92 read is the G92, since every G92 Run sends is read back; in a job the whole offset is compared
 * with the saved offset alone.
 *
 * `g92` and `g54`..`g59` are printed in the current units, `ofs` always in mm (@cite EN config_app.c:430-435
 * `_fic`, config.h:275 F_CONVERT), so the reads are converted with the units read beside them.
 */
import { offsetAddsUp } from '@synthetos/schema';
import type { SessionSnapshot } from './session/snapshot.ts';
import type { Axis } from './session/types.ts';

const XYZ = ['x', 'y', 'z'] as const;
const MM_PER_INCH = 25.4;

/** Below this (mm) a difference is report rounding, not an offset: 3 decimals, in inches 0.0127 mm a step. */
function offsetToleranceMm(unit: number): number {
  return unit === 0 ? 0.03 : 0.005;
}

type Xyz = Readonly<Record<'x' | 'y' | 'z', number>>;

function readXyz(s: SessionSnapshot, token: string): Xyz | null {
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

function readNumber(s: SessionSnapshot, token: string): number | undefined {
  const r = s.values[token];
  return r !== undefined && r.status === 0 && typeof r.value === 'number' ? r.value : undefined;
}

function liveXyz(v: Readonly<Partial<Record<Axis, number>>>): Xyz | null {
  return XYZ.every((a) => typeof v[a] === 'number' && Number.isFinite(v[a])) ? { x: v.x as number, y: v.y as number, z: v.z as number } : null;
}

/** The saved offset of coordinate system `coor` (1 = G54 .. 6 = G59) as read, or null (G53, unknown, not read). */
function savedOffset(s: SessionSnapshot, coor: number | undefined): Xyz | null {
  return coor !== undefined && coor >= 1 && coor <= 6 ? readXyz(s, `g${String(53 + coor)}`) : null;
}

const scaled = (v: Xyz, k: number): Xyz => ({ x: v.x * k, y: v.y * k, z: v.z * k });

/** The reads beside `ofs`, mm: the G92 and the saved offset of the system read with it. Null without all of them. */
function parts(s: SessionSnapshot): { readonly saved: Xyz; readonly g92: Xyz; readonly addsUp: boolean } | null {
  const ofs = readXyz(s, 'ofs');
  const g92 = readXyz(s, 'g92');
  const saved = savedOffset(s, readNumber(s, 'coor'));
  if (ofs === null || g92 === null || saved === null) return null;
  const inInches = (readNumber(s, 'unit') ?? s.live.unit) === 0;
  const mm = [saved, g92].map((v) => scaled(v, inInches ? MM_PER_INCH : 1)) as [Xyz, Xyz];
  return { saved: mm[0], g92: mm[1], addsUp: offsetAddsUp(ofs, mm, inInches) };
}

/** `ofs` is an old one, or holds a tool length: it is no total of what is in force. */
export function totalOffsetOld(s: SessionSnapshot): boolean {
  return parts(s)?.addsUp === false;
}

/** At rest beside such an `ofs`: the G92 as read. Null while `ofs` adds up, and in a job, which can change the G92. */
function readAtRest(s: SessionSnapshot): Xyz | null {
  const inJob = s.job !== null && s.job.startedAt !== null && s.job.endedAt === null;
  const read = inJob ? null : parts(s);
  return read === null || read.addsUp ? null : read.g92;
}

/** What `ofs` was when it was read, mm: in a job after an old one, the sum of its parts instead. */
function totalAtRead(s: SessionSnapshot): Xyz | null {
  const read = parts(s);
  if (read === null || read.addsUp) return readXyz(s, 'ofs');
  return { x: read.saved.x + read.g92.x, y: read.saved.y + read.g92.y, z: read.saved.z + read.g92.z };
}

/** The G92 offset the board applies now, mm, X Y Z, with the units it reports in; null when the reports or reads needed are missing. */
function estimate(s: SessionSnapshot): { readonly g92: Xyz; readonly unit: number } | null {
  // Separate reads can share a clock tick. Only a single complete report establishes a pair.
  const paired = s.live.pairedAxes;
  if (!paired) return null;
  const mpo = liveXyz(s.live.mpo);
  const pos = liveXyz(s.live.pos);
  const ofs = totalAtRead(s);
  const g92 = readXyz(s, 'g92');
  const unitRead = readNumber(s, 'unit');
  // Display only (OD-19): the reported `pos` is in the reports' units; this estimate marks the readout, it writes nothing.
  const unit = s.live.unit ?? unitRead;
  if (mpo === null || pos === null || ofs === null || g92 === null || unit === undefined) return null;
  const k = unit === 0 ? MM_PER_INCH : 1;
  const kRead = (unitRead ?? unit) === 0 ? MM_PER_INCH : 1;
  // A coordinate system selected since the read: its saved offset is not a G92.
  const coorRead = readNumber(s, 'coor');
  const from = savedOffset(s, coorRead);
  const to = savedOffset(s, s.live.coor ?? coorRead);
  const out = { x: 0, y: 0, z: 0 };
  for (const a of paired) {
    const saved = from === null || to === null ? 0 : (to[a] - from[a]) * kRead;
    out[a] = g92[a] * kRead + (mpo[a] - pos[a] * k - ofs[a]) - saved;
  }
  return { g92: out, unit };
}

/** The G92 offset the board applies now, mm, X Y Z; null when the reports or reads needed are missing. */
export function temporaryOffsetNow(s: SessionSnapshot): Xyz | null {
  return readAtRest(s) ?? (s.live.pairedAxes?.length === XYZ.length ? estimate(s)?.g92 ?? null : null);
}

/** True when the board's work position includes a G92 offset now; null when it cannot be told. */
export function temporaryOffsetActive(s: SessionSnapshot): boolean | null {
  const atRest = readAtRest(s);
  if (atRest !== null) return XYZ.some((a) => atRest[a] !== 0);
  const e = estimate(s);
  // The job-end GET can establish G92 directly even when no paired report followed Stop.
  if (e === null || !s.live.pairedAxes?.length) {
    const ended = s.job?.endedAt;
    const read = s.values['g92'];
    const offset = readXyz(s, 'g92');
    if (ended == null || !read || read.at < ended || !offset) return null;
    return XYZ.some(a => offset[a] !== 0);
  }
  const tol = offsetToleranceMm(e.unit);
  // A single matching pair can prove a shift. Only all three can rule it out.
  if (s.live.pairedAxes?.some(a => Math.abs(e.g92[a]) > tol)) return true;
  return s.live.pairedAxes?.length === XYZ.length ? false : null;
}
