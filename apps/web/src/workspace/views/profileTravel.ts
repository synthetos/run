import type { MachineProfile } from '../library.ts';
import { placeholderBed } from '../machineBeds.ts';
import { CATALOGUE } from '../machineDrawings.ts';
import { connected, snapshotOf, type LiveView } from '../model.ts';

function isKnownUnit(unit: number | null | undefined): unit is 0 | 1 {
  return unit === 1 || unit === 0;
}

function boardTravel(settings: LiveView['readout']['settings'], scale: number): number[] | null {
  const board: number[] = [];
  for (const a of ['x', 'y', 'z']) {
    const lo = settings[`${a}tn`];
    const hi = settings[`${a}tm`];
    // As in travelCheck.travelLimits, a disabled side or equal bounds give no comparable extent.
    if (settings[`${a}am`] !== 1 || typeof lo !== 'number' || typeof hi !== 'number'
        || !Number.isFinite(lo) || !Number.isFinite(hi) || lo <= -1000000 || hi - lo < 0.00001) return null;
    board.push(Number(((hi - lo) * scale).toPrecision(12)));
  }
  return board;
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
  if (!board || !board.every(Number.isFinite)) return null;
  const travel = { x: board[0]!, y: board[1]!, z: board[2]! };
  return { ...connection, settings, travel, tolerance: settingsUnit === 0 ? 0.0254 : 0.00001 };
}

export function firstTravel(machine: MachineProfile, view: LiveView | null | undefined) {
  if (machine.templateId !== 'custom' || machine.bed || machine.boardId) return {};
  const base = CATALOGUE.find(t => t.id === 'custom')!.travel;
  if (machine.travel.x !== base.x || machine.travel.y !== base.y || machine.travel.z !== base.z) return {};
  const board = reportedTravel(machine, view);
  return board ? { travel: board.travel } : {};
}

export function travelPatch(machine: MachineProfile, travel: MachineProfile['travel']) {
  const bed = machine.bed;
  if (!bed) return { travel };
  const derived = placeholderBed({ travel });
  return { travel, bed: {
    ...bed, revision: bed.revision + 1, savedAt: new Date().toISOString(),
    width: derived.width, depth: derived.depth, source: derived.source,
    toMachine: { ...bed.toMachine, z: derived.toMachine.z },
  } };
}
