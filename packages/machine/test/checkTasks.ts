import { onJobPrepAnswer } from '../src/session/job/load.ts';
import { LoadRunner } from '../src/session/job/loadRunner.ts';
import { reduceWorkspace } from '../src/session/loadCompletion.ts';
import type { JobLayerTx } from '../src/session/job/contract.ts';
import type { SessionEvent } from '../src/session/types.ts';

export function checkTasks(t: JobLayerTx) {
  const tasks: Array<() => void> = [];
  let longest = 0;
  const clock = {
    now: () => performance.now(),
    postTask: (run: () => void) => tasks.push(run),
    setTimeout: () => { throw new Error('unexpected timer'); },
    clearTimeout: () => {},
  };
  function send(event: SessionEvent) {
    const result = reduceWorkspace(t.config, t.s, event);
    t.s = result.state;
    for (const effect of result.effects) t.emit(effect);
    runner.observe();
    return result.effects;
  }
  const runner = new LoadRunner(clock, () => t.s, send);
  runner.observe();
  function next() {
    const run = tasks.shift();
    if (!run) throw Error('missing check task');
    const at = performance.now();
    run();
    longest = Math.max(longest, performance.now() - at);
  }
  function drain() {
    while (tasks.length) next();
    return longest;
  }
  return { next, send, drain };
}

export function answerFinalPrep(...args: Parameters<typeof onJobPrepAnswer>) {
  onJobPrepAnswer(...args);
  checkTasks(args[0]).drain();
}
