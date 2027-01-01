/**
 * Each stop step (hold, flush) must complete within this, milliseconds (SAFETY §4.4 step 3). On its own, because the
 * firmware page's session uses it too, and that page may not contain the motion modules.
 */
export const STOP_STEP_MS = 3000;
