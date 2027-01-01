import type { SetupBoard, Values } from './types.ts';
import type { Patch } from './changes.ts';

interface Activation {
  previous: number | null;
  motors: Set<string>;
}

// A replaced draft (discard, reload, restore) never inherits automatic edits.
const automatic = new WeakMap<Values, Map<string, Activation>>();

export function axisDraft(board: SetupBoard, draft: Readonly<Record<string,number>>, patch: Patch) {
  const pending = new Map(automatic.get(draft));
  const edits = {...patch};
  for (const axis of board.axes) {
    const key = axis.keys.mode;
    const previous = pending.get(key);
    const motors = new Set(previous?.motors);
    for (const motor of board.motors) {
      const token = motor.keys.axis;
      if (!(token in patch)) continue;
      if (patch[token] === axis.value) motors.add(token);
      else motors.delete(token);
    }
    if (key in patch) {
      // A direct mode choice supersedes the automatic change, even at the same value.
      if (board.motors.some(m => patch[m.keys.axis] === axis.value)) {
        pending.set(key,{previous:draft[key] ?? null,motors});
      } else pending.delete(key);
    } else if (previous) {
      if (motors.size) pending.set(key,{...previous,motors});
      else {
        edits[key] = previous.previous;
        pending.delete(key);
      }
    }
  }
  return {edits, remember: (next: Values) => automatic.set(next,pending)};
}
