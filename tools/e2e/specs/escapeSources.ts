import type { Worker } from '@playwright/test';

interface Poll { hold: number; stat: number; vel: number }
export type Source = { route: 'direct' | 'broadcast' | 'unknown' } | { route: 'poll'; status: Poll };
export interface Sources { nextEscapeSource(): Source }

// Observe the worker's actual message dispatch and frozen reducer effects, not the
// order of endpoint writes. A poll can beat the broadcast. No bundle changes.
export async function traceSources(worker: Worker): Promise<void> {
  await worker.evaluate(() => {
    const queue: Source[] = [];
    (globalThis as unknown as Sources).nextEscapeSource = () => queue.shift() ?? { route: 'unknown' };
    const active: { event?: MessageEvent } = {};
    const data = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data')!;
    Object.defineProperty(MessageEvent.prototype, 'data', {
      ...data, get(this: MessageEvent) {
        if (this.eventPhase !== Event.NONE) active.event = this;
        return data.get!.call(this);
      },
    });

    interface Read { purpose: string; token: string }
    interface State {
      job?: { phase: string };
      polled?: Poll & { failed: boolean };
      expected?: Read[];
      writing?: Read;
    }
    let previous: State | undefined;
    let pending = false;
    function route(event: MessageEvent | undefined): Source | undefined {
      if (!event?.eventPhase) return;
      if (event.target === self && event.data?.intent === 'feedhold') return { route: 'direct' };
      if (event.target instanceof BroadcastChannel && event.data?.kind === 'stop-request' &&
          event.data.action === 'pause') return { route: 'broadcast' };
      return;
    }
    // A poll finishes with qr. At reducer exit polled is cleared, so read
    // the three earlier answers from the state entering that transition.
    function poll(value: State): Source {
      const p = previous?.polled;
      // Control answers may precede queued job answers, and the answer
      // can arrive before the transport acknowledges the write.
      const next = previous?.expected?.find(e => e.purpose === 'poll') ?? previous?.writing;
      if (p && !p.failed && next?.purpose === 'poll' && next.token === 'qr' &&
          previous?.job?.phase === 'pausing' && value.polled === null) {
        return { route: 'poll', status: { hold: p.hold, stat: p.stat, vel: p.vel } };
      }
      return { route: 'unknown' };
    }
    function observe(value: State & { kind?: string; name?: string }): void {
      if (value.kind === 'writeRealtime' && value.name === 'feedhold') {
        const source = route(active.event);
        if (source) queue.push(source);
        else pending = true;
      }
      if (!('polled' in value && 'expected' in value)) return;
      if (pending) {
        queue.push(poll(value));
        pending = false;
      }
      previous = value;
    }
    const freeze = Object.freeze;
    Object.freeze = ((value: object) => {
      if (value && typeof value === 'object') observe(value);
      return freeze(value);
    }) as typeof Object.freeze;
  });
}
