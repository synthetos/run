import { expect, it } from 'vitest';
import { enSim, get } from './helpers.ts';

it.each([450.01, 450.02, 450.03, 450.04, 450.05, 450.06, 450.07])('models the factory A rates of %s in degrees per minute', fb => {
  const s = enSim({ start: 'ready', build: { fb, fv: 0.97, hv: 8, layout: 10002 } });
  expect(get(s, 'a')).toMatchObject({ vm: 230400, fr: 230400 });
});
