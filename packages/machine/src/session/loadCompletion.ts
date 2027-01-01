import { receipt } from './job/resumeCheck.ts';
import type { ModesFinished } from './job/loadTicket.ts';
import { reduceOverrides } from './overrides/reducer.ts';
import { Tx } from './reducers/transaction.ts';
import { abandonLoad, abandonStart, checkedText, finishModes, finishStart } from './job/load.ts';
import { ownsCheck } from './job/loadRunner.ts';
import { JOB_PREP_TOKENS } from './job/limits.ts';
import { sessionSettings } from './settingWrite.ts';
import { patchJob, jobEvent } from './jobState.ts';
import type { LoadFinished, SessionConfig, SessionState, SessionEvent, Transition } from './types.ts';

function completeLoad(config: SessionConfig, state: SessionState, event: LoadFinished | ModesFinished): Transition {
  if (event.ticket.purpose === 'resume' || !ownsCheck(state, event.ticket)) return { state, effects: [] };
  if ((event.type === 'modesFinished') !== (event.ticket.purpose === 'modes')) return { state, effects: [] };
  const t = new Tx(config, state);
  if (event.type === 'modesFinished' || event.plan) patchJob(t, { check: undefined });
  if (event.type === 'modesFinished') {
    if (event.needs) finishModes(t, event.at, event.needs);
    else abandonLoad(t, event.at, 'the check failed');
  } else if (!event.plan) abandonLoad(t, event.at, 'the check failed');
  else if (event.ticket.purpose === 'start') finishStart(t, event.at, event.plan);
  else {
    const { plan } = event;
    const { report } = plan;
    // On re-zero, refresh the next review without rewriting the last run's
    // line map, stop point or receipt. Start always prepares its own plan.
    const previousEnd = state.job!.previousEnd;
    if (previousEnd) patchJob(t, { report, phase: previousEnd, previousEnd: undefined });
    else patchJob(t, { ...plan, retryCheck: false, phase: report.blocked ? 'blocked' : 'ready' });
    jobEvent(t, event.at, report.blocked ? 'error' : 'info', checkedText(plan, report));
  }
  const result = t.done();
  if (event.ticket.purpose === 'load') return result;
  // The core pumps queued mode writes and reads through the usual byte gate.
  const pumped = reduceOverrides(config, result.state, event);
  return { state: pumped.state, effects: [...result.effects, ...pumped.effects] };
}

function settingsChanged(before: SessionState, after: SessionState): boolean {
  if (before.values === after.values) return false;
  if (JOB_PREP_TOKENS.some(k => before.values[k] !== after.values[k])) return true;
  const dialect = before.dialect;
  if (!dialect) return true;
  const previous = sessionSettings(dialect.id, before.values);
  const next = sessionSettings(dialect.id, after.values);
  return Object.keys(previous).length !== Object.keys(next).length || Object.keys(previous).some(k => previous[k] !== next[k] || before.values[k] !== after.values[k]);
}

function changed(before: SessionState, after: SessionState) {
  return before.base !== after.base || before.dialect !== after.dialect || before.epoch !== after.epoch
    || before.overlays !== after.overlays || before.motion !== after.motion
    || before.notices.homedAxes !== after.notices.homedAxes
    || before.values['hom'] !== after.values['hom']
    || before.live.home !== after.live.home || settingsChanged(before, after);
}

function positionChanged(a: SessionState, b: SessionState) {
  return a.live.coor !== b.live.coor || a.live.unit !== b.live.unit || a.live.dist !== b.live.dist
    || (['x', 'y', 'z', 'a', 'b', 'c'] as const).some(axis => a.live.mpo[axis] !== b.live.mpo[axis]);
}

function interrupt(event: SessionEvent) {
  return event.type === 'intent' && ['feedhold', 'stopJob', 'spindleOffNow', 'settingsWrite'].includes(event.request.intent);
}

/** A completion is a new transaction. Preserve the core's stop effects in their original order. */
export function reduceWorkspace(config: SessionConfig, before: SessionState, event: SessionEvent): Transition {
  if (event.type === 'loadFinished' || event.type === 'modesFinished') return completeLoad(config, before, event);
  if (event.type === 'intent' && event.request.intent === 'resume') {
    const proof = receipt(event.request);
    if (proof) {
      if (!ownsCheck(before, proof.ticket)) return { state: before, effects: [] };
      const done = reduceOverrides(config, before, event);
      return clearTicket(config, done);
    }
  }
  const result = reduceOverrides(config, before, event);
  return cancelInterrupted(config, before, event, result);
}

function clearTicket(config: SessionConfig, result: Transition): Transition {
  const t = new Tx(config, result.state);
  // A matched Resume cannot unload its job. Interrupts already require the same job source.
  patchJob(t, { check: undefined });
  return { ...result, state: t.done().state };
}

function cancelInterrupted(config: SessionConfig, before: SessionState, event: SessionEvent, result: Transition) {
  const s = result.state;
  const check = before.job?.check;
  if (!s.job || s.job.source !== before.job?.source) return result;
  if (!check && s.job.phase !== 'loading' && s.job.phase !== 'checking') return result;
  if (!interrupt(event) && !(check && invalidated(before, s))) return result;
  return restartOrCancel(config, before, event, result);
}

function paused(event: SessionEvent): event is Extract<SessionEvent, { type: 'intent' }> {
  return event.type === 'intent' && event.request.intent === 'feedhold';
}

function restartOrCancel(config: SessionConfig, before: SessionState, event: SessionEvent, result: Transition) {
  const s = result.state;
  const check = before.job?.check;
  // The final quiet position reply can overtake the review begun by an offset
  // receipt. Replace its ticket so no slice from the earlier position can commit.
  if (check?.purpose === 'load' && ownsCheck(s, check) && endpointReceived(before, s)) {
    const next = new Tx(config, s);
    patchJob(next, { check: { ...check } });
    return { ...result, state: next.done().state };
  }
  if (check?.purpose === 'resume') return clearTicket(config, result);
  const t = new Tx(config, s);
  const at = 'at' in event ? event.at : undefined;
  const failed = before.live.awaitingAxes === 'requested' && s.live.awaitingAxes === 'retry';
  if (paused(event) && s.job?.phase === 'checking') abandonStart(t, event.at, 'Pause was pressed');
  else abandonLoad(t, at ?? 0, failed ? 'position not verified' : 'the check was interrupted', !failed);
  // Stop or loss may already have ended a Start. Retire that ticket too,
  // after abandonLoad has had a chance to recover a previous receipt.
  patchJob(t, { check: undefined });
  return { state: t.done().state, effects: [...result.effects, ...t.fx] };
}

function invalidated(before: SessionState, after: SessionState) {
  const check = before.job!.check!;
  return !ownsCheck(after, check) || changed(before, after) || positionChanged(before, after)
    || (check.purpose === 'resume' && before.job?.toolChange !== after.job?.toolChange);
}

function endpointReceived(before: SessionState, after: SessionState): boolean {
  return before.live.awaitingAxes === 'requested' && after.live.awaitingAxes === undefined
    && after.values['mpo'] !== before.values['mpo'] && after.values['mpo']?.status === 0
    && after.base.startsWith('IDLE_') && !after.motion && !after.overlays.length;
}
