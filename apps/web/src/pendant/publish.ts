import type { Watch, WatchState } from '../cloud/pendant/messages.ts';

/** Live changes, authenticated tick replies and position ageing share one rate limit. */
export function publish(
  read: () => Extract<Watch, { kind: 'status' }>,
  send: (value: Watch) => void,
  subscribe: (sample: () => void) => () => void,
  end: () => void,
) {
  let previous: WatchState | undefined;
  let last = '';
  let next = 0;
  let trailing: ReturnType<typeof setTimeout> | undefined;
  const flush = (now: number) => {
    const status = read();
    const key = JSON.stringify(status);
    if (key === last) return;
    next = now + 100;
    last = key;
    send(status);
    if (previous !== undefined && status.state !== previous) send({ kind: 'log', line: status.state });
    previous = status.state;
  };
  function sample() {
    try {
      const now = performance.now();
      if (now < next) {
        trailing ??= setTimeout(() => {
          trailing = undefined;
          sample();
        }, Math.ceil(next - now));
        return;
      }
      clearTimeout(trailing);
      trailing = undefined;
      flush(now);
    } catch {
      // A projection failure must never propagate through the live signal.
      end();
    }
  }
  // The ready listener guards this first read before any resources are installed.
  flush(performance.now());
  const unsubscribe = subscribe(sample);
  const timer = setInterval(sample, 100);
  return { sample, stop() { unsubscribe(); clearInterval(timer); clearTimeout(trailing); } };
}
