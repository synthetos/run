/** Pins used by the Board illustration come from the generated board definition. */
import { describe, expect, it } from 'vitest';
import { h } from 'preact';
import { tinygV8, v8Pins } from '../src/workspace/boardFacts.ts';
import { PinCard } from '../src/workspace/views/board/pin.tsx';
import { root, text } from './tree.ts';
import { boardView } from './boardViews.ts';


describe('TinyG v8 pins', () => {
  it('lists every connector pin of the board definition with its own label, plus four terminals per motor', () => {
    const board = tinygV8();
    expect(board).not.toBeNull();
    const pins = v8Pins(tinygV8());
    for (const c of board?.connectors ?? []) for (const p of c.pins) expect(pins.find((x) => x.ref === `${c.id}.${p.n}`)?.label).toBe(p.label);
    expect(pins.filter((p) => p.role === 'motor')).toHaveLength(16);
    const spin = pins.find((p) => p.signal === 'out.spindleEnable');
    expect(spin).toMatchObject({ ref: 'J6.3', label: 'Spindle', mcu: 'PA5' });
    expect(spin?.keys).toContain('spep');
    expect(pins.find((p) => p.ref === 'J7.3')).toMatchObject({ label: 'Xmin', function: 'X minimum switch input', keys: ['xsn', 'st'] });
    expect(pins.find((p) => p.signal === 'out.coolant')?.note).toMatch(/share/);
  });

  it('the pin card names an input by its one name from the settings file (review finding 10)', () => {
    const pin = v8Pins(tinygV8()).find((p) => p.ref === 'J7.3')!;
    const card = text(root(h(PinCard, { pin, view: boardView(), onClose: () => undefined })));
    expect(card).toContain('X min switch');
    expect(card).not.toContain('X minimum switch input');
  });
});

it('has no pins without a board and only motor terminals without connectors', () => {
  expect(v8Pins(null)).toEqual([]);
  const board = tinygV8()!;
  const { count, currentSetting, microsteps } = board.motors;
  const pins = v8Pins({ ...board, connectors: [], motors: { count, currentSetting, microsteps } });
  expect(pins).toHaveLength(16);
  expect(pins.at(-1)).toMatchObject({ ref: 'M4.4', keys: ['4ma', '4sa', '4tr', '4mi', '4po', '4pm'], src: board.source.note });
  expect(pins[0]?.note).toMatch(/^The motor driver\./);
});

it.each([
  ['in.unknown', 'input', 'Switch input', ['st']],
  ['in.limit-max-a', 'input', 'A maximum switch input', ['asx', 'st']],
  ['out.unknown', 'output', 'Output', []],
] as const)('shows %s without inventing an MCU pin', (signal, role, label, keys) => {
  const board = tinygV8()!;
  const connector = { ...board.connectors![0]!, pins: [{ n: 1, label: 'Signal', signal }] };
  const pin = v8Pins({ ...board, pins: [], connectors: [connector] })[0];
  expect(pin).toMatchObject({ signal, role, function: label, keys });
  expect(pin).not.toHaveProperty('mcu');
  expect(pin).not.toHaveProperty('note');
});

it('keeps recognised nets in order and only quotes a supply rating for a known board', () => {
  const board = tinygV8()!;
  const pins = (['GND', 'NC', '3V3', 'VMOT'] as const).map((net, i) => ({ n: i + 1, net, label: net }));
  const connectors = [{ ...board.connectors![0]!, pins }];
  const output = v8Pins({ ...board, connectors });
  expect(output.slice(0, 4).map(p => p.role)).toEqual(['ground', 'logic-supply', 'motor-supply', 'motor']);
  expect(output[1]?.note).toContain('not 5 V tolerant');
  expect(output[2]?.note).toContain('recommended');
  expect(v8Pins({ ...board, id: 'unlisted', connectors })[2]).not.toHaveProperty('note');
});
