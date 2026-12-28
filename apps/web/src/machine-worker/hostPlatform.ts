import type { PlatformInfo, SessionClock } from '@synthetos/machine';

/** The worker's clock: performance.now and the worker's own timers. */
export function realClock(): SessionClock {
  return {
    now: () => performance.now(),
    // A fresh task per slice avoids the nested-timer clamp. Never drain a chain of microtasks.
    postTask(callback) {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        port2.close();
        callback();
      };
      port2.postMessage(null);
    },
    setTimeout: (callback, delayMs) => setTimeout(callback, delayMs) as unknown as number,
    clearTimeout: (id) => clearTimeout(id),
  };
}

/**
 * What the platform rule reads in the worker: `navigator.userAgent` only,
 * the one reviewed navigator property it needs (run/no-capability-lookup).
 * `userAgentData` and `maxTouchPoints` would also catch Android's "desktop
 * site" mode and a touch iPad; reading them is a gate change for review.
 */
export function workerPlatform(): PlatformInfo | undefined {
  return typeof navigator === 'undefined' ? undefined : { userAgent: navigator.userAgent };
}
