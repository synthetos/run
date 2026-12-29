import type { Watch, WatchState } from '../cloud/pendant/messages.ts';

/** Live changes, authenticated tick replies and a trailing timer share one rate limit. */
export function publish(
  read: () => Extract<Watch, { kind: 'status' }>,
  send: (value: Watch) => void,
  subscribe: (sample: () => void) => () => void,
) {
  let previous: WatchState | undefined;
  let last = '';
  let next = 0;
  const sample = () => {
    const now = performance.now();
    if (now < next) return;
    const status = read();
    const key = JSON.stringify(status);
    if (key === last) return;
    next = now + 100;
    last = key;
    send(status);
    if (previous !== undefined && status.state !== previous) send({ kind: 'log', line: status.state });
    previous = status.state;
  };
  sample();
  const unsubscribe = subscribe(sample);
  const timer = setInterval(sample, 100);
  return { sample, stop() { unsubscribe(); clearInterval(timer); } };
}
