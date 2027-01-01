import type { Motor, Part, SetupBoard, Values } from './types.ts';

interface Selection {
  readonly fresh?: string;
  readonly coolant?: boolean;
}

function powered(board: SetupBoard, values: Values, motor: Motor) {
  const power = values[motor.keys.power];
  return typeof power === 'number' && power !== board.power.off;
}

export function partners(board: SetupBoard, values: Values, motor: Motor): Motor[] {
  const axis = values[motor.keys.axis];
  if (!powered(board, values, motor) || !board.axes.some(a => a.value === axis)) return [];
  return board.motors.filter(m => m.id !== motor.id && powered(board, values, m) && values[m.keys.axis] === axis);
}

/** Values are the board readings overlaid with the current draft. An unread place is never offered as free. */
export function freePlaces(board: SetupBoard, values: Values, kind: Part['kind'], selection: Selection = {}) {
  if (kind === 'motor') return board.motors.filter(m => values[m.keys.power] === board.power.off);
  if (kind === 'switch' || kind === 'probe') {
    return board.inputs.filter(i => values[i.key] === board.modes.off && i.id !== selection.fresh && (kind === 'switch' || i.probe));
  }
  const output = board[kind];
  return output ? [output] : [];
}

export function items(board: SetupBoard, values: Values, selection: Selection = {}): Part[] {
  const result: Part[] = [];
  for (const item of board.motors) {
    if (powered(board, values, item)) result.push({ kind:'motor', item });
  }
  const { homing, limit, both, probe, off } = board.modes;
  for (const item of board.inputs) {
    const mode = values[item.key];
    if (mode === homing || mode === limit || mode === both || (mode === off && item.id === selection.fresh)) {
      result.push({ kind:'switch', item });
    }
  }
  for (const item of board.inputs) {
    if (values[item.key] === probe) result.push({ kind:'probe', item });
  }
  if (board.spindle) result.push({ kind:'spindle', item:board.spindle });
  if (board.coolant && selection.coolant) result.push({ kind:'coolant', item:board.coolant });
  return result;
}
