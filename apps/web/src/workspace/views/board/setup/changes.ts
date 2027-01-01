import type { Axis, Motor, Part, SetupBoard, Values } from './types.ts';

// Draft edits only. A null patch means unavailable, a null entry removes a draft.
export type Patch = Record<string, number | null>;
type Movable = Exclude<Part, { kind: 'spindle' | 'coolant' }>;

export function put(board: SetupBoard, read: Values, planned: Values, part: Movable): Patch | null {
  if (part.kind === 'motor') {
    const key = part.item.keys.power;
    const was = read[key];
    if (planned[key] !== board.power.off || typeof was !== 'number') return null;
    return { [key]: was === board.power.off ? board.power.inUse : was };
  }
  const { off, probe } = board.modes;
  if (planned[part.item.key] !== off) return null;
  if (part.kind === 'switch') return {};
  if (!part.item.probe) return null;
  const patch: Patch = {};
  for (const input of board.inputs) {
    if (planned[input.key] === probe) patch[input.key] = off;
  }
  patch[part.item.key] = probe;
  return patch;
}

export function takeAway(board: SetupBoard, part: Movable): Patch {
  if (part.kind !== 'motor') return { [part.item.key]: board.modes.off };
  const patch: Patch = {};
  for (const key of Object.values(part.item.keys)) patch[key] = null;
  patch[part.item.keys.power] = board.power.off;
  return patch;
}

export function setAxis(board: SetupBoard, planned: Values, motor: Motor, axis: Axis): Patch | null {
  const mode = planned[axis.keys.mode];
  if (typeof mode !== 'number') return null;
  const patch: Patch = { [motor.keys.axis]: axis.value };
  if (mode === board.axisModes.off) patch[axis.keys.mode] = board.axisModes.normal;
  return patch;
}

const opposite = { cwLow:'ccwLow', ccwLow:'cwLow', cwHigh:'ccwHigh', ccwHigh:'cwHigh' } as const;

// Keep the original split even when the first edit happens to make both values equal.
export function spindleSpeed(spindle: NonNullable<SetupBoard['spindle']>, read: Values, side: keyof typeof opposite, value: number): Patch | null {
  const key = spindle.keys[side];
  const other = spindle.keys[opposite[side]];
  if (!key || typeof read[key] !== 'number') return null;
  return other && read[other] === read[key] ? { [key]: value, [other]: value } : { [key]: value };
}

// The page supplies its gated draft setter. This module has no access to the board or the store.
export function applyPatch(read: Values, patch: Patch, setDraft: (key: string, value: number | null, source: 'hand') => void, typedAngle?: string) {
  for (const [key,value] of Object.entries(patch)) {
    setDraft(key, key !== typedAngle && value === read[key] ? null : value, 'hand');
  }
}
