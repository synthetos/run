import type { Patch } from './changes.ts';
import type { SetupBoard, Values } from './types.ts';

/** Offer a draft correction only for an actual refusal from the settings planner. */
export function homingFix(board: SetupBoard, read: Values, draft: Values, issue: {key:string; code:string}): {label:string; patch:Patch} | null {
  if (issue.code !== 'multipleHomingSwitches') return null;
  const axis = board.inputs.find(i => i.key === issue.key)?.axis;
  const { homing, both, limit, off } = board.modes;
  const planned = { ...read, ...draft };
  const ends = board.inputs.filter(i => i.axis === axis && (planned[i.key] === homing || planned[i.key] === both));
  if (ends.length !== 2) return null;
  const older = ends.find(i => planned[i.key] === read[i.key]) ?? ends[0]!;
  return {
    label: 'Stop homing at ' + older.name,
    patch: { [older.key]: planned[older.key] === both ? limit : off },
  };
}
