import { expect, it } from 'vitest';
import { project, pick, startView, terminals } from '../src/workspace/views/board/picture/scene3d.ts';
import { v8 } from '../src/workspace/views/board/picture/tinygV8h.ts';

it('finds each screw under its projection, including after turning and resizing', () => {
  const pins = terminals(v8);
  expect(pins).toHaveLength(36);
  for (const view of [startView, {...startView,yaw:1,tilt:1.3,width:360,height:300,zoom:1.2}]) {
    for (const pin of pins) expect(pick(view,pins,project(view,pin.at))).toBe(pin.ref);
    expect(pick(view,pins,[-100,-100])).toBeNull();
  }
});
