import { reduceOverrides } from './overrides/reducer.ts';
import { Tx } from './reducers/transaction.ts';
import { abandonLoad, checkedText } from './job/load.ts';
import { ownsCheck } from './job/loadRunner.ts';
import { JOB_PREP_TOKENS } from './job/limits.ts';
import { sessionSettings } from './settingWrite.ts';
import type { LoadFinished } from './job/loadTicket.ts';
import { patchJob, jobEvent } from './jobState.ts';
import type { SessionConfig, SessionState, SessionEvent, Transition } from './types.ts';

function completeLoad(config: SessionConfig, state: SessionState, event: LoadFinished): Transition {
  if (!ownsCheck(state, event.ticket)) return { state, effects: [] };
  const t = new Tx(config, state);
  const plan = event.plan;
  if (!plan) abandonLoad(t, event.at, 'the check failed');
  else {
    const { report } = plan;
    patchJob(t, { ...plan, check: undefined, phase: report.blocked ? 'blocked' : 'ready' });
    jobEvent(t, event.at, report.blocked ? 'error' : 'info', checkedText(plan, report));
  }
  return t.done();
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
  if (event.type === 'loadFinished') return completeLoad(config, before, event);
  const result = reduceOverrides(config, before, event);
  const s = result.state;
  if (s.job?.phase !== 'loading' || s.job.source !== before.job?.source) return result;
  if (!interrupt(event) && !(before.job.check && changed(before, s))) return result;
  const t = new Tx(config, s);
  abandonLoad(t, 'at' in event ? event.at ?? 0 : 0, 'the check was interrupted');
  return { ...result, state: t.done().state };
}
