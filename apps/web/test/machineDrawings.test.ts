import { expect, it } from 'vitest';
import { camera, machineDrawing } from '../src/workspace/machineDrawings.ts';

it.each([
  ['xcarve', '-507.0 -667.9 1227.8 690.8', 110, 24],
  ['shapeoko', '-516.3 -747.7 1214.0 774.3', 78, 21],
  ['lead', '-500.0 -655.9 1194.2 673.9', 104, 31],
  ['workbee', '-500.0 -825.6 1210.4 831.5', 111, 35],
  ['router6040', '-523.5 -753.3 994.5 771.3', 63, 11],
  ['custom', '-500.0 -836.4 1238.0 884.8', 28, 0],
] as const)('preserves the framing and detail paths of %s', (id, viewBox, count, faint) => {
  const drawing = machineDrawing(id);
  expect(drawing.viewBox).toBe(viewBox);
  expect(drawing.paths).toHaveLength(count);
  expect(drawing.paths.filter(path => path.cls === 'detail faint')).toHaveLength(faint);
  expect(drawing.paths[0]?.cls).toBe(id === 'custom' ? 'dim' : 'ground');
  expect(machineDrawing(id)).toBe(drawing);
});

it('uses the custom drawing for unrecognised profiles', () => {
  expect(machineDrawing('unknown')).toEqual(machineDrawing('custom'));
});

it('projects a 90 degree azimuth along positive X with elevation in degrees', () => {
  const { c, r, u } = camera(90, 30);
  expect(c[0]).toBeCloseTo(Math.sqrt(3) / 2);
  expect(c[2]).toBeCloseTo(0.5);
  expect(r[1]).toBeCloseTo(1);
  expect(u[0]).toBeCloseTo(-0.5);
});
