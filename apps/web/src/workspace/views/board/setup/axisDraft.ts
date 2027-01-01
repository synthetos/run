import type { SetupBoard } from './types.ts';
import type { Patch } from './changes.ts';

import { automatic } from '../../../settings/axisOrigin.ts';

export function axisDraft(board: SetupBoard, draft: Readonly<Record<string,number>>, patch: Patch, read: Readonly<Record<string,unknown>>) {
  const pending = new Map(automatic.get(draft));
  const edits = {...patch};
  for (const axis of board.axes) {
    const key = axis.keys.mode;
    const previous = pending.get(key);
    if (key in patch) {
      // A direct mode choice supersedes the automatic change, even at the same value.
      if (board.motors.some(m => patch[m.keys.axis] === axis.value)) {
        pending.set(key,{previous:draft[key] ?? null});
      } else pending.delete(key);
    } else if (previous) {
      const drives = board.motors.some(({keys})=>{
        const value = (key:string) => key in patch ? patch[key] : draft[key];
        if ((value(keys.power) ?? read[keys.power]) === board.power.off) return false;
        const assigned = value(keys.axis);
        // An old mapping alone cannot override an explicit Off.
        return assigned === axis.value ||
          (assigned == null && previous.previous === null && read[keys.axis] === axis.value);
      });
      if (!drives) {
        edits[key] = previous.previous;
        pending.delete(key);
      }
    }
  }
  return {edits, remember: (next: Readonly<Record<string,number>>) => automatic.set(next,pending)};
}
