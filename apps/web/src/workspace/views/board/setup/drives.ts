export const drives = { screws: [2, 4, 5, 8, 10], teeth: [16, 20], pitch: 2, ratios: [1, 3, 4, 6] } as const;

type Drive =
  | { kind: 'screw'; lead: number }
  | { kind: 'belt'; teeth: number; pitch: number }
  | { kind: 'gear'; ratio: number };

/** Millimetres per motor revolution for a linear axis, degrees for a rotary axis. */
export function travelPerTurn(drive: Drive): number | null {
  if (drive.kind === 'belt' && (!Number.isInteger(drive.teeth) || drive.teeth <= 0)) return null;
  const travel = drive.kind === 'gear' ? 360 / drive.ratio
    : drive.kind === 'belt' ? drive.teeth * drive.pitch : drive.lead;
  return Number.isFinite(travel) && travel > 0 ? travel : null;
}
