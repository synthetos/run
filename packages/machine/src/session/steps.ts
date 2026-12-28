/** Synchronous callers consume the same ordered work as the cooperative checker. */
export function complete<T>(work: Generator<void, T>): T {
  for (;;) {
    const next = work.next();
    if (next.done) return next.value;
  }
}
