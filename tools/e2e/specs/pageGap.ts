/** Development only. Install with worker.evaluate(watchGaps) before Start.
 * No messages to the machine. Each visible epoch has its own high-water mark.
 */
export function watchGaps(): void {
  let last = 0;
  let epoch = -1;
  let sequence = 0;
  const meter = { maxMs: 0, samples: 0 };
  Object.assign(globalThis, { runPageGap: meter });
  globalThis.addEventListener('message', (event: MessageEvent) => {
    const pulse = event.data;
    if (pulse?.kind !== 'pagePulse' || pulse.sequence <= sequence) return;
    sequence = pulse.sequence;
    const now = performance.now();
    if (epoch !== pulse.epoch || !pulse.visible) {
      last = 0;
      epoch = pulse.epoch;
      meter.maxMs = meter.samples = 0;
    }
    if (!pulse.visible) return;
    if (last) {
      meter.samples++;
      meter.maxMs = Math.max(meter.maxMs, now - last);
    }
    last = now;
  });
}
export function pageGap(): { maxMs: number; samples: number } {
  return (globalThis as unknown as { runPageGap: { maxMs: number; samples: number } }).runPageGap;
}
