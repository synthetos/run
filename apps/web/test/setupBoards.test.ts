import { BOARD_DEFINITIONS, settingsDefsFor } from '@synthetos/schema';
import { describe, expect, it } from 'vitest';
import { v8 } from '../src/workspace/views/board/picture/tinygV8h.ts';
import { v8Setup } from '../src/workspace/views/board/setup/boards/tinygV8h.ts';
import { items, partners } from '../src/workspace/views/board/setup/parts.ts';

const defs = settingsDefsFor('tinyg-en')!;
const board = v8Setup(defs)!;

describe('setup board data', () => {
  it('uses only reviewed writable keys for the matching dialect', () => {
    expect(v8Setup(settingsDefsFor('tinyg-449-stock')!)).toBeUndefined();
    const groups = [...board.motors, ...board.axes, board.spindle!];
    const keys = [...groups.flatMap(group => Object.values(group.keys)), ...board.inputs.map(i => i.key),
      ...board.inputs.map(i => i.contact), board.probeContact];
    for (const key of keys) expect(defs.tokens.get(key!)?.write, key).toBeDefined();
  });
  it('places each input at its own pin and each motor at its own connector', () => {
    const hw = BOARD_DEFINITIONS.find(d => d.id === board.id)!;
    expect(board.motors).toHaveLength(hw.motors.count.value);
    expect(board.inputs.map(i => i.id).sort()).toEqual(defs.inputs.map(i => i.id).sort());
    for (const input of board.inputs) {
      const terminal = v8.connectors.flatMap(c => c.pins).find(p => p.ref === input.pin);
      expect(terminal?.name.toLowerCase()).toBe(input.id);
    }
    expect(board.motors.map(m => m.connector)).toEqual(v8.connectors.filter(c => c.motor).map(c => c.id));
  });
  it('six outputs with unrelated keys and no direction setting share the same part rules', () => {
    const motors = Array.from({length:6}, (_, n) => ({
      id: String(n), name: 'Output ' + n, connector: 'J' + n, spot: [n, 0] as const,
      keys: {axis: 'route' + n, power: 'drive' + n},
    }));
    const other = { ...board, id:'other', motors, inputs:[], spindle: {...board.spindle!, keys:{on:'start'}} };
    const values = {drive1:2,drive5:1,route1:0,route5:0};
    expect(items(other, values).map(p => p.item.id)).toEqual(['1','5','spindle']);
    expect(partners(other, values, motors[5]!)).toEqual([motors[1]]);
  });
});
