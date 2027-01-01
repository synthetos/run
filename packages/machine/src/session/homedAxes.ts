/**
 * Which axes this connection saw homed by a homing cycle (independent review 2026-11-08, S2; OD-23, OD-24).
 *
 * The board's `home` is 1 once the axes with homing switches are homed, and after a G28.3 (set machine position by
 * hand) as well; on edge-next a machine without an X switch reports `home` 1 after a Y and Z homing. So "the position
 * is known" is decided per axis: an axis counts only when a homing cycle this connection sent named it and the
 * read-back after it says that axis homed (`hom`), and until a G28.3 sets it by hand. The list lives in the session's
 * notices, which end with the link. It is also emptied when the board may have lost its homing within the
 * connection (re-review 2026-11-09, S1): a FAULT (and the reset behind it), a shutdown or panic (edge-next's
 * cm_shutdown unhomes every axis), or a read of `home` that shows 0; a read of `hom` drops each axis it shows at 0.
 *
 * Pure functions over the reducer's transition.
 */
import type { JogAxis, SessionState } from './types.ts';

interface NoticeTx {
  s: SessionState;
  set(patch: Partial<SessionState>): void;
}

// A board with a missing id is read-only, but must still show the same
// quarantine as a board that returned the empty id when it was recorded.
export function homeRecordKey(identity: SessionState['identity']): string {
  return identity?.id ?? '';
}

export function homReads(s: SessionState): Readonly<Record<string, unknown>> {
  const v = s.values['hom'];
  return v !== undefined && v.status === 0 && typeof v.value === 'object' && v.value !== null ? (v.value as Readonly<Record<string, unknown>>) : {};
}

/** A homing cycle of `axes` ended and its read-back is in: the axes it says homed are known from now on. */
export function noteHomed(t: NoticeTx, axes: readonly JogAxis[]): void {
  const hom = homReads(t.s);
  const now = new Set(t.s.notices.homedAxes ?? []);
  for (const a of axes) if (hom[a] === 1 && (a !== 'a' || rotaryAvailable(t.s))) now.add(a);
  t.set({ notices: { ...t.s.notices, homedAxes: [...now] } });
}

/** A G28.3 set `axes` here by hand: they are no longer known from a homing. */
export function noteSetByHand(t: NoticeTx, axes: readonly JogAxis[]): void {
  if (!t.s.notices.homedAxes?.some(a => axes.includes(a))) return;
  const now = t.s.notices.homedAxes.filter((a) => !axes.includes(a));
  t.set({ notices: { ...t.s.notices, homedAxes: now } });
}

/** The board may have lost its homing (a FAULT, a reset, a shutdown or panic): no axis is known from a homing now. */
export function forgetHomed(t: NoticeTx): void {
  if ((t.s.notices.homedAxes ?? []).length > 0) t.set({ notices: { ...t.s.notices, homedAxes: [] } });
}

/** A read of `home` or `hom` was answered: a `home` of 0 forgets every axis, a `hom` forgets each axis it shows at 0. */
export function noteHomingRead(t: NoticeTx, token: string, status: number, value: unknown): void {
  if (/^[xyza](?:am)?$/.test(token)) {
    const axis = token[0] as JogAxis;
    const mode = axisMode(t.s, axis);
    if (mode !== 1 && !(axis === 'a' && mode === 3)) noteSetByHand(t, [axis]);
    return;
  }
  if (status !== 0) return;
  // Partial searches can leave the aggregate flag at zero until the last switch.
  if (token === 'home' && value === 0 && t.s.motion?.op !== 'home') forgetHomed(t);
  if (token !== 'hom' || typeof value !== 'object' || value === null) return;
  const hom = value as Readonly<Record<string, unknown>>;
  const now = t.s.notices.homedAxes ?? [];
  const kept = now.filter((a) => hom[a] !== 0);
  if (kept.length !== now.length) t.set({ notices: { ...t.s.notices, homedAxes: kept } });
}

/** True when `axis` was homed by a cycle this connection saw, the board still reports that axis homed, and nothing since says otherwise. */
export function axisHomedHere(s: SessionState, axis: string): boolean {
  const a = axis.toLowerCase() as JogAxis;
  return hasEvidence(s, a) && !s.overlays.includes('UNKNOWN');
}

const axes = ['x', 'y', 'z', 'a'] as const;

function axisMode(s: SessionState, a: JogAxis): unknown {
  const group = s.values[a];
  const single = s.values[a + 'am'];
  if (single && (!group || single.at >= group.at)) return single.status === 0 ? single.value : undefined;
  if (group?.status !== 0 || !group.value || typeof group.value !== 'object') return undefined;
  const fields = group.value as Record<string, unknown>;
  return fields['am'] ?? fields[a + 'am'];
}

export function rotaryConfigured(s: SessionState): boolean {
  const r = s.rotary;
  return r?.epoch === s.epoch && !!r.board && r.board === s.identity?.id;
}

/** `$aam` by the newest read of it, or null while it is not known. */
export function rotaryMode(s: SessionState): number | null {
  const mode = axisMode(s, 'a');
  return typeof mode === 'number' ? mode : null;
}

export function rotaryAvailable(s: SessionState): boolean {
  const mode = rotaryMode(s);
  return rotaryConfigured(s) && (mode === 1 || mode === 3);
}

/** The board counts A as a length over its radius (`$aam` 3), not in degrees. */
export function rotaryLength(s: SessionState): boolean {
  return rotaryMode(s) === 3;
}

export function bindRotary(t: NoticeTx, { epoch, board, sequence }: NonNullable<SessionState['rotary']>): void {
  const prev = t.s.rotary;
  if (epoch !== t.s.epoch || (prev?.epoch === epoch && sequence <= prev.sequence)) return;
  t.set({ rotary: { epoch, board, sequence } });
  noteSetByHand(t, ['a']);
  if (t.s.base === 'IDLE_HOMED' || t.s.base === 'IDLE_UNHOMED') {
    t.set({ base: allSwitchHomed(t.s) ? 'IDLE_HOMED' : 'IDLE_UNHOMED' });
  }
}

/** A configured axis cannot be certified by an unread, disabled or inhibited motor. */
export function missingSwitchAxes(s: SessionState): JogAxis[] | null {
  const missing: JogAxis[] = [];
  for (const a of axes) {
    if (a === 'a' && !rotaryConfigured(s)) continue;
    const mode = axisMode(s, a);
    if (mode !== 0 && mode !== 1 && mode !== 2 && !(a === 'a' && mode === 3)) return null;
    if (mode === 0 || mode === 2 || !hasEvidence(s, a)) missing.push(a);
  }
  return missing;
}

function hasEvidence(s: SessionState, a: JogAxis): boolean {
  return (a !== 'a' || rotaryAvailable(s)) && s.live.home === 1 && s.notices.homedAxes?.includes(a) === true && homReads(s)[a] === 1;
}

export function allSwitchHomed(s: SessionState): boolean {
  return missingSwitchAxes(s)?.length === 0;
}
