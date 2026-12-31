import { expect, it } from 'vitest';
import { cutKind } from '../src/workspace/cutKind.ts';

it.each([
  ['Drill mounting holes', 'drill'], ['Clear the centre pocket', 'pocket'], ['Cut out with tabs', 'profile'],
  ['2D Adaptive1', 'adaptive'], ['2D Contour2', 'profile'], ['V-Carve letters', 'v-carve'], ['Slot1', 'slot'],
  ['Finish profile', 'finish'], ['Outside', 'profile'], ['Bore 8 mm', 'drill'], ['Pocket 3', 'pocket'],
])('reads %s as %s', (name, kind) => { expect(cutKind(name)).toBe(kind); });

it.each(['Whole file', 'Tool 5', 'After the tool change', 'Engrave1', 'Face', 'Drilling jig pocket', ''])('does not guess from "%s"', name => {
  expect(cutKind(name)).toBeNull();
});
