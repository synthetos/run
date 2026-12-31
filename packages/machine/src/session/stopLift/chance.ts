/**
 * A run's one chance to lift Z after Stop job (SAFETY §4.4a Safe Z). It is armed when the job starts, with everything
 * the lift depends on. Only the first stop of the run can open it, and only a Stop job pressed while the file runs or
 * is fully paused. Every other stop, a second press, a changed setting and any overlay close it for good.
 *
 * It follows each transition of the reducer and writes nothing: no stop waits for it.
 */
import type { JobState, SessionConfig, SessionEvent, SessionIntent, SessionState, Transition } from '../types.ts';
import { afterEvent } from './doubt.ts';
import { liftBuild } from './eligibility.ts';
import { liftTarget } from './target.ts';
import type { LiftBinding, LiftChance, LiftClosed, LiftSetting } from './types.ts';

export function withLiftChance(config: SessionConfig, before: SessionState, event: SessionEvent, result: Transition): Transition {
  const { state } = result;
  const liftSetting = event.type === 'liftSetting' ? newerSetting(state, event) : state.liftSetting;
  const s = liftSetting === state.liftSetting ? state : { ...state, liftSetting };
  const job = s.job === null ? null : withLift(s.job, nextChance(config, before, event, s));
  return s === state && job === s.job ? result : { ...result, state: Object.freeze({ ...s, job }) };
}

function newerSetting(s: SessionState, { type: _type, ...next }: Extract<SessionEvent, { type: 'liftSetting' }>): LiftSetting | undefined {
  const old = s.liftSetting;
  if (next.epoch !== s.epoch || (old?.epoch === next.epoch && next.sequence <= old.sequence)) return old;
  return Object.freeze(next);
}

function withLift(job: JobState, lift: LiftChance | undefined): JobState {
  return job.lift === lift ? job : Object.freeze({ ...job, lift });
}

const closed = (why: LiftClosed): LiftChance => ({ state: 'closed', why });

function nextChance(config: SessionConfig, before: SessionState, event: SessionEvent, s: SessionState): LiftChance | undefined {
  const job = s.job as JobState;
  if (job.phase === 'checking') return undefined; // a new run
  if (job.phase === 'preparing' && before.job?.phase === 'checking') return arm(config, s);
  const lift = job.lift;
  if (lift === undefined || lift.state === 'closed') return lift;
  if (s.overlays.length > 0) return closed('notClear');
  if (!sameAsAtStart(s, lift.bound)) return closed('changed');
  const pressed = event.type === 'intent' ? stopPress(event.request) : null;
  if (pressed !== null) return afterPress(lift, before, pressed, (event as { readonly at: number }).at);
  if (job.endedAt !== null) return closed('ended');
  if (lift.state === 'open') return afterEvent(lift, before, event, s);
  return s.motion?.reason === 'stopJob' ? closed('thisStop') : lift;
}

/** The values the file was checked with are fresh here, and nothing of the job has been sent. */
function arm(config: SessionConfig, s: SessionState): LiftChance | undefined {
  const build = liftBuild(config, s);
  const setting = s.liftSetting;
  if (build === null || setting?.epoch !== s.epoch || setting.board !== s.identity?.id || setting.choice === 'off') return undefined;
  const target = liftTarget(s, setting.choice);
  return target === null ? closed('noTarget') : { state: 'armed', bound: Object.freeze({ setting, build, ...target }) };
}

/** The setting object is replaced whenever the page sends a newer one. */
function sameAsAtStart(s: SessionState, { setting, build }: LiftBinding): boolean {
  const id = s.identity;
  return s.liftSetting === setting && s.epoch === setting.epoch && id?.id === setting.board && id.hv === build.hv && id.fb === build.fb && (id.fbs ?? null) === build.fbs;
}

type Press = Extract<SessionIntent, { intent: 'stopJob' | 'feedhold' | 'spindleOffNow' }>;

/** A person's stop. The release of a jog button is none. */
function stopPress(request: SessionIntent): Press | null {
  if (request.intent !== 'stopJob' && request.intent !== 'feedhold' && request.intent !== 'spindleOffNow') return null;
  return 'release' in request ? null : request;
}

function afterPress(lift: Exclude<LiftChance, { state: 'closed' }>, before: SessionState, press: Press, at: number): LiftChance {
  if (lift.state === 'open') return closed('pressedAgain');
  if (press.intent === 'feedhold') return lift; // Pause ends no job
  if (press.intent !== 'stopJob' || press.origin !== 'page' || !canLiftFrom(before)) return closed('thisStop');
  return { state: 'open', bound: lift.bound, at, tick: at };
}

/** The file runs, or an ordinary Pause has fully stopped it. Not at a stop point, nor on the way into one. */
function canLiftFrom(s: SessionState): boolean {
  const j = s.job as JobState;
  if (s.motion !== null || j.stopping || (j.stop !== null && j.stop.kind !== 'end')) return false;
  if (j.phase === 'paused') return s.base === 'HELD';
  // The board itself may stand at a stop Run has not shown yet.
  return (j.phase === 'running' || j.phase === 'ending') && s.live.machineClass !== 'programStop' && !s.live.hold;
}
