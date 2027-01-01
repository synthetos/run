/**
 * The terminals in the board drawing lie as on the real TinyG v8h, seen with USB at the left and the motors at the
 * bottom (pads in synthetos-hardware, boards/TinyGv8h). A drawing in reverse can make a person wire a switch wrong.
 */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { describe, expect, it } from 'vitest';

import { BoardPicture, tipPlace } from '../src/workspace/views/board/picture/BoardPicture.tsx';
import { v8 } from '../src/workspace/views/board/picture/tinygV8h.ts';
import { tinygV8, v8Pins, connectorPins } from '../src/workspace/boardFacts.ts';

interface Place { readonly ref: string; readonly x: number; readonly y: number }

/** Every terminal with its contact's centre, in document order (the order of the Tab key). */
function places(connector: string): Place[] {
  const svg = renderToString(h(BoardPicture, { drawing:v8,pins:v8Pins(tinygV8()),selected: null, settings: {}, onSelect: () => undefined }));
  return svg.split('data-pin="').slice(1).map((part) => {
    const circle = /<circle cx="([\d.]+)" cy="([\d.]+)"/.exec(part)!;
    return { ref: part.slice(0, part.indexOf('"')), x: Number(circle[1]), y: Number(circle[2]) };
  }).filter((p) => p.ref.startsWith(`${connector}.`));
}

const labels = (connector: string, list: readonly Place[]) => list.map((p) => connectorPins(connector,tinygV8()).find((x) => x.ref === p.ref)!.label);
const leftToRight = (list: readonly Place[]) => [...list].sort((a, b) => a.x - b.x);

describe.each([
  ['J8', ['Amax', 'Amin', 'Zmax', 'Zmin', '3.3v', 'GND']],
  ['J7', ['Ymax', 'Ymin', 'Xmax', 'Xmin', '3.3v', 'GND']],
  ['J6', ['Coolant', 'SpinPWM', 'SpinDir', 'Spindle', '3.3v', 'GND']],
])('%s', (connector, order) => {
  it('has its terminals from left to right as on the board, GND at the right', () => {
    expect(labels(connector, leftToRight(places(connector)))).toEqual(order);
  });

  it('is reached by the Tab key in the same order', () => {
    expect(labels(connector, places(connector))).toEqual(order);
  });

  it('shows each name over its own terminal', () => {
    for (const p of places(connector)) expect(tipPlace(v8,p.ref).x).toBe(p.x);
  });
});

it('J8, J7 and J6 follow each other from left to right', () => {
  const x = ['J8', 'J7', 'J6'].map((c) => places(c)[0]!.x);
  expect(x).toEqual([...x].sort((a, b) => a - b));
});

it('J1 has GND straight above the motor supply', () => {
  const [gnd, vmot] = places('J1') as [Place, Place];
  expect(labels('J1', [gnd, vmot])).toEqual(['GND', 'Vmot']);
  expect(gnd.x).toBe(vmot.x);
  expect(gnd.y).toBeLessThan(vmot.y);
  expect([tipPlace(v8,'J1.1').x, tipPlace(v8,'J1.2').x]).toEqual([gnd.x, vmot.x]);
});

it.each(['M1', 'M2', 'M3', 'M4'])('%s shows each name over its own terminal', (motor) => {
  const list = places(motor);
  expect(list).toHaveLength(4);
  expect(leftToRight(list).map(p=>tipPlace(v8,p.ref).name)).toEqual(['A1','A2','B1','B2']);
  for (const p of list) expect(tipPlace(v8,p.ref).x).toBe(p.x);
});
