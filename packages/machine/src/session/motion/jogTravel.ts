import { isReadAllowed } from '@synthetos/schema';
import { axisHomedHere } from '../homedAxes.ts';
import type { JobTx } from '../jobState.ts';
import { mm } from '../motionLines.ts';
import { travelLimits } from '../travelCheck.ts';
import type { JogAxis, JogFeed, SessionState } from '../types.ts';
import { clearMotionNotice } from './effects.ts';
import { JOG_AXES, LETTER } from './limits.ts';

function measured(s: SessionState, axis: JogAxis) {
  const group = s.values[axis];
  const unit = group?.travelUnit;
  const start = s.live.mpo[axis];
  if (!group || (unit !== 0 && unit !== 1) || start === undefined || !Number.isFinite(start) ||
      s.live.mpoAt === undefined || s.live.awaitingAxes || s.live.missingAxes?.includes(axis)) return;
  // A newer individual read may have been printed in different units.
  if (['tn', 'tm'].some(k => (s.values[axis + k]?.at ?? -1) >= group.at)) return;
  const limits = travelLimits({ ...s, values: { ...s.values, unit: { ...group, value: unit } } })[LETTER[axis]];
  return limits.kind === 'unread' ? undefined : { start, limits };
}

function checking(a: JogAxis) { return `Checking ${LETTER[a]} travel…`; }

/** Keep a budget in pieces, independent of the planner's changing free count. */
export function jogBudget(t: JobTx, jog: JogFeed) {
  const axes = JOG_AXES.filter(a => jog.axes[a] && axisHomedHere(t.s, a));
  const bounds = [];
  for (const axis of axes) {
    const sample = measured(t.s, axis);
    if (!sample || t.s.live.jogRead) {
      const live = t.s.live;
      if (!live.jogRead) t.set({ live: { ...live, jogRead: { axes, pending: true } } });
      return checking(axis);
    }
    const { start, limits } = sample;
    const edge = limits.kind === 'none' ? null : jog.axes[axis] === 1 ? limits.max : limits.min;
    bounds.push({ axis, start, delta: pieceDelta(jog, axis, jog.pieceMm), edge });
  }
  return bounds;
}

function pieceDelta(jog: JogFeed, axis: JogAxis, pieceMm: number): number {
  return Number(mm(jog.axes[axis] === 1 ? pieceMm : -pieceMm));
}

/** A hold jog whose pieces could only be sized now, before the first one: its travel budget counts in that size. */
export function sized(jog: JogFeed, pieceMm: number): JogFeed {
  return { ...jog, pieceMm, bounds: jog.bounds.map(b => ({ ...b, delta: pieceDelta(jog, b.axis, pieceMm) })) };
}

/** An axis setting the jog needs was not answered. */
export function couldNotCheck(axis: JogAxis): string { return `Run could not check ${LETTER[axis]} travel. Try the jog again.`; }

export function pastTravel(s: SessionState, jog: JogFeed): string | undefined {
  for (const { axis, start, delta, edge } of jog.bounds) {
    if (!axisHomedHere(s, axis)) return checking(axis);
    const end = start + delta * (jog.sent + 1);
    if (edge !== null && (delta > 0 ? end > edge + 1e-9 : end < edge - 1e-9)) {
      return `${LETTER[axis]} would go past its travel limit.`;
    }
  }
  return undefined;
}

/** A refused press carries no motion across this read. Only a new press can start. */
export function refreshJog(t: JobTx): boolean {
  const { live, dialect, values, notices } = t.s;
  const read = live.jogRead;
  if (!read || !dialect) return false;
  const { axes } = read;
  const tokens = ['unit', ...axes, 'mpo'];
  if (read.pending && tokens.every(token => isReadAllowed(dialect.id, token))) {
    t.set({ live: { ...live, jogRead: { axes, pending: false } },
      queue: tokens.map(token => ({ token, purpose: 'seed', jogTravel: true })) });
    return true;
  }
  const { jogRead: _done, ...rest } = live;
  const endpoint = values['mpo']?.value;
  const missing = axes.find(a => !read.received?.includes(a) || !read.received.includes('mpo') ||
    !endpoint || typeof endpoint !== 'object' || !(a in endpoint) || !measured(t.s, a));
  // Never let an old endpoint survive a partial or dropped refresh.
  if (missing) {
    const mpo = { ...rest.mpo };
    for (const axis of axes) delete mpo[axis];
    t.set({ live: { ...rest, mpo } });
    t.set({ notices: { ...notices, motion: { kind: 'refused', text: couldNotCheck(missing), at: live.lastRxAt as number } } });
  } else {
    t.set({ live: rest });
    if (notices.motion?.text.startsWith('Run could not check ')) clearMotionNotice(t);
  }
  return false;
}
