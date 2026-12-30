import { Timeline } from './timeline.ts';

type Setup = (sim: Timeline) => (action: string) => void;

function replay(seed: number, actions: readonly string[], setup: Setup, initial = false) {
  let completed = 0;
  try {
    const apply = setup(new Timeline(seed));
    for (const action of actions) {
      completed++;
      apply(action);
    }
    return null;
  } catch (cause) {
    if (cause instanceof Error && 'code' in cause && typeof cause.code === 'string' && cause.code) {
      return { completed, cause, signature: cause.code };
    }
    if (initial) throw cause;
    // Removing a prerequisite can make the candidate invalid.
    return null;
  }
}

/** Each replay must construct fresh state. Pass only public action labels.
 * Throw an Error with a stable string code for each invariant. Use only
 * synchronous callbacks and fake asynchronous services driven by Timeline.
 * Minimise by deletion until removing any one event loses this failure.
 * The reported seed and trace can be supplied directly to scenario again. */
export function scenario(seed: number, actions: readonly string[], setup: Setup): void {
  const failure = replay(seed, actions, setup, true);
  if (!failure) return;
  let trace = actions.slice(0, failure.completed);
  let i = 0;
  while (i < trace.length) {
    const shorter = trace.slice(0, i).concat(trace.slice(i + 1));
    const retry = replay(seed, shorter, setup);
    if (retry?.signature === failure.signature) {
      trace = shorter.slice(0, retry.completed);
      i = 0;
    } else i++;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    if (replay(seed, trace, setup)?.signature !== failure.signature) throw new Error('failure not reproducible');
  }
  throw new Error(`${failure.signature} seed=${seed} trace=${JSON.stringify(trace)}`, { cause: failure.cause });
}
