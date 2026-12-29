import type { Watch, WatchState } from '../cloud/pendant/messages.ts';

/** Sample the latest view independently of machine updates. Never replay history. */
export function publish(read: () => Extract<Watch, { kind: 'status' }>, send: (value: Watch) => void) {
  let previous: WatchState | undefined;
  let last = '';
  const sample = () => {
    const status = read();
    const key = JSON.stringify(status);
    if (key === last) return;
    last = key;
    send(status);
    if (previous !== undefined && status.state !== previous) send({ kind: 'log', line: status.state });
    previous = status.state;
  };
  sample();
  const timer = setInterval(sample, 100);
  return () => clearInterval(timer);
}
