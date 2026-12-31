import type { MachineProfile } from '../library.ts';
import { placeholderBed } from '../machineBeds.ts';
import { CATALOGUE } from '../machineDrawings.ts';
import { connected, snapshotOf, type LiveView } from '../model.ts';

function isKnownUnit(unit: number | null | undefined): unit is 0 | 1 {
  return unit === 1 || unit === 0;
}

function boardTravel(settings: LiveView['readout']['settings'], scale: number) {
  const travel = { x: 0, y: 0, z: 0 };
  let top = 0;
  for (const a of ['x', 'y', 'z'] as const) {
    const lo = settings[`${a}tn`];
    const hi = settings[`${a}tm`];
    // As in travelCheck.travelLimits, a disabled side or equal bounds give no comparable extent.
    if (settings[`${a}am`] !== 1 || typeof lo !== 'number' || typeof hi !== 'number'
        || !Number.isFinite(lo) || !Number.isFinite(hi) || lo <= -1000000 || hi - lo < 0.00001) return null;
    travel[a] = Number(((hi - lo) * scale).toPrecision(12));
    if (a === 'z') top = Number((lo * scale).toPrecision(12));
  }
  return [travel.x, travel.y, travel.z, top].every(Number.isFinite) ? { travel, top } : null;
}

function currentBoard(machine: MachineProfile, view: LiveView) {
  if (!connected(view) || view.apply.kind === 'writing') return null;
  const s = snapshotOf(view);
  const id = s?.identity?.id;
  if (!s || !id?.trim() || s.overlays.length || (machine.boardId && machine.boardId !== id)) return null;
  return { id, epoch: s.epoch, dialectId: s.classification?.dialectId };
}

export function reportedTravel(machine: MachineProfile, view: LiveView | null | undefined) {
  if (!view) return null;
  const connection = currentBoard(machine, view);
  const { phase, settings, settingsUnit, settingsEpoch, dialectId } = view.readout;
  if (!connection || settingsEpoch !== connection.epoch || dialectId !== connection.dialectId ||
      !['recorded', 'match', 'drift'].includes(phase.kind) || !isKnownUnit(settingsUnit)) return null;
  const board = boardTravel(settings, settingsUnit === 0 ? 25.4 : 1);
  if (!board) return null;
  return { ...connection, settings, ...board, tolerance: settingsUnit === 0 ? 0.0254 : 0.00001 };
}

// Setup may store a placeholder with dimensions the operator has already edited.
function untouched(machine: MachineProfile, boardTop?: number) {
  const bed = machine.bed;
  if (!bed) return true;
  const base = placeholderBed(machine);
  return bed.source.kind === 'placeholder' && bed.width === base.width && bed.depth === base.depth &&
    bed.thickness === base.thickness && (bed.toMachine.z === base.toMachine.z || bed.toMachine.z === boardTop);
}

export function firstTravel(machine: MachineProfile, view: LiveView | null | undefined) {
  if (machine.templateId !== 'custom' || !untouched(machine) || machine.boardId) return {};
  const base = CATALOGUE.find(t => t.id === 'custom')!.travel;
  if (machine.travel.x !== base.x || machine.travel.y !== base.y || machine.travel.z !== base.z) return {};
  const board = reportedTravel(machine, view);
  return board ? travelPatch(machine, board) : {};
}

export function travelPatch(machine: MachineProfile, { travel, top }: NonNullable<ReturnType<typeof reportedTravel>>) {
  if (!untouched(machine, top)) return { travel };
  // An implicit bed assumes Z zero at the top. Persist the actual lower limit
  // when that assumption would shift the bed in machine coordinates.
  const bed = machine.bed ?? placeholderBed({ travel });
  if (!machine.bed && top === bed.toMachine.z) return { travel };
  return { travel, bed: {
    ...bed, revision: bed.revision + 1, savedAt: new Date().toISOString(),
    width: travel.x, depth: travel.y, toMachine: { ...bed.toMachine, z: top },
  } };
}
