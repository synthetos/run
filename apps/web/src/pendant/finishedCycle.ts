// Shared by the page and machine worker. Keep the worker independent of the workspace.
type CycleReport = {
  readonly classification: { readonly dialectId: string | null } | null;
  readonly live: { readonly machineClass?: string; readonly hold?: number; readonly vel?: number };
};

/**
 * The page's copy of the one stat-3 rule (SAFETY H14 as amended 2026-11-02; machine session resting.ts): on
 * edge-next only, PROGRAM_STOP with hold 0 and no velocity is a finished cycle, not a pause. A program pause
 * (M0, hold 6) and every other dialect keep stat 3 as held or moving.
 */
export function finishedCycle(snapshot: CycleReport): boolean {
  const live = snapshot.live;
  return snapshot.classification?.dialectId === 'tinyg-en' && live.machineClass === 'programStop' && live.hold === 0 && live.vel === 0;
}
