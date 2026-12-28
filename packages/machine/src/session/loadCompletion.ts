import type { ModesFinished } from './job/loadTicket.ts';
import { reduceOverrides } from './overrides/reducer.ts';
import { Tx } from './reducers/transaction.ts';
import { abandonLoad, checkedText, finishModes, finishStart } from './job/load.ts';
import { ownsCheck } from './job/loadRunner.ts';
import { JOB_PREP_TOKENS } from './job/limits.ts';
import { sessionSettings } from './settingWrite.ts';
import { patchJob, jobEvent } from './jobState.ts';
import type { LoadFinished, SessionConfig, SessionState, SessionEvent, Transition } from './types.ts';

function completeLoad(config: SessionConfig, state: SessionState, event: LoadFinished | ModesFinished): Transition {
  if (!ownsCheck(state, event.ticket)) return { state, effects: [] };
  if ((event.type === 'modesFinished') !== (event.ticket.purpose === 'modes')) return { state, effects: [] };
  const t = new Tx(config, state);
  patchJob(t, { check: undefined });
  if (event.type === 'modesFinished') {
    if (event.needs) finishModes(t, event.at, event.needs);
    else abandonLoad(t, event.at, 'the check failed');
  } else if (!event.plan) abandonLoad(t, event.at, 'the check failed');
  else if (event.ticket.purpose === 'start') finishStart(t, event.at, event.plan);
  else {
    const { plan } = event;
    const { report } = plan;
    patchJob(t, { ...plan, phase: report.blocked ? 'blocked' : 'ready' });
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
  return Object.keys(previous).length !== Object.keys(next).length || Object.keys(previous).some(k => previous[k] !== next[k]);
}

function changed(before: SessionState, after: SessionState) {
  return before.base !== after.base || before.dialect !== after.dialect || before.epoch !== after.epoch
    || before.overlays !== after.overlays || before.motion !== after.motion
    || before.notices.homedAxes !== after.notices.homedAxes
    || before.values['hom'] !== after.values['hom']
    || before.live.home !== after.live.home || settingsChanged(before, after);
}

function interrupt(event: SessionEvent) {
  return event.type === 'intent' && ['feedhold', 'stopJob', 'spindleOffNow', 'settingsWrite'].includes(event.request.intent);
}

/** A completion is a new transaction. Preserve the core's stop effects in their original order. */
export function reduceWorkspace(config: SessionConfig, before: SessionState, event: SessionEvent): Transition {
  if (event.type === 'loadFinished' || event.type === 'modesFinished') return completeLoad(config, before, event);
  const result = reduceOverrides(config, before, event);
  return cancelInterrupted(config, before, event, result);
}

function cancelInterrupted(config: SessionConfig, before: SessionState, event: SessionEvent, result: Transition) {
  const s = result.state;
  const check = before.job?.check;
  if (!s.job || s.job.source !== before.job?.source) return result;
  if (!check && s.job.phase !== 'loading' && s.job.phase !== 'checking') return result;
  if (!interrupt(event) && !(check && (!ownsCheck(s, check) || changed(before, s)))) return result;
  const t = new Tx(config, s);
  patchJob(t, { check: undefined });
  abandonLoad(t, 'at' in event ? event.at ?? 0 : 0, 'the check was interrupted');
  return { state: t.done().state, effects: [...result.effects, ...t.fx] };
}
