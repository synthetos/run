/**
 * The work zero note (owner, 2026-11-09): what plan versus board means, in one sentence, never a dump of coordinates.
 * "Your work zero is 129 mm from where you planned it." when both are known; "Can't compare until the machine is
 * homed." with [Home] when the machine position is not set (without homing set up: "until the machine position is
 * set"); the full comparison behind More. Pure.
 */
import type { Note } from '../notes/notes.ts';
import type { RunZeroCheck } from '../zeroPlan.ts';
import { Z_NOTE_MM } from '../../preview/livePlacement.ts';

type Differing = Extract<RunZeroCheck, { state: 'differs' }>;

/** How far apart, and the Z part in a few words when it matters. Under 1 mm it keeps a decimal, never "0 mm". */
function distance(board: Differing['board'], plan: NonNullable<Differing['plan']>): { readonly far: string; readonly z: string } {
  const mm = Math.hypot(board.x - plan.x, board.y - plan.y, board.z - plan.z);
  const dz = board.z - plan.z;
  return {
    far: `${mm < 0.95 ? mm.toFixed(1) : Math.round(mm).toLocaleString('en-US')} mm`,
    z: Math.abs(dz) > Z_NOTE_MM ? ` (Z ${Math.abs(dz).toFixed(1)} mm ${dz < 0 ? 'lower' : 'higher'})` : '',
  };
}

/** The Run list's words for the same distance; null when there is nothing to measure. */
export function zeroDistance(zero: RunZeroCheck): string | null {
  if (zero.state !== 'differs' || zero.plan === null || zero.comparable === false) return null;
  const { far, z } = distance(zero.board, zero.plan);
  return `${far} from your plan${z}.`;
}

export function zeroNote(zero: RunZeroCheck, established: boolean, canHome: boolean): Note {
  const detail = zero.text;
  if (zero.state === 'match') return { id: 'zero', topic: 'Work zero', title: 'Work zero matches your plan.', body: 'The job cuts where you placed it.', detail, tone: 'info' };
  if (zero.state === 'unknown') return { id: 'zero', topic: 'Work zero', title: 'Work zero not read yet.', body: 'Run reads it from the board.', detail, tone: 'warn' };
  if (zero.comparable === false) return { id: 'zero', topic: 'Work zero', title: 'Work zero not compared.', body: detail, detail, tone: 'warn', link: { kind: 'step', step: 'zero', label: 'Go to Zero' } };
  if (zero.source === 'setup' && !established) {
    // A board with no homing set up can still set its position here (Set machine position); the note says that.
    if (!canHome) return { id: 'zero', topic: 'Work zero', title: 'Work zero not compared.', body: 'Can’t compare until the machine position is set.', detail, tone: 'warn' };
    return { id: 'zero', topic: 'Work zero', title: 'Work zero not compared.', body: 'Can’t compare until the machine is homed.', detail, tone: 'warn', link: { kind: 'action', action: 'show-home', label: 'Home' } };
  }
  const plan = zero.plan;
  if (plan === null) return { id: 'zero', topic: 'Work zero', title: 'No plan for work zero.', body: 'Start cuts from the board’s work zero.', detail, tone: 'warn', link: { kind: 'step', step: 'zero', label: 'Go to Zero' } };
  const { far, z } = distance(zero.board, plan);
  return { id: 'zero', topic: 'Work zero', title: 'Work zero isn’t where you planned it.', body: `Your work zero is ${far} from where you planned it${z}.`, detail, tone: 'warn', link: { kind: 'step', step: 'zero', label: 'Go to Zero' } };
}
