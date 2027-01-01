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

it('picks the drawn screw heads, including the taller power pair at the lowest tilt',()=>{
  const pins = terminals(v8);
  for (const width of [350,820]) for (const tilt of [1.3,.95,.59,.25]) {
    const view = {...startView,tilt,width,height:width*.8};
    for (const {ref,at:[x,,z]} of pins) {
      const height = ref.startsWith('J1.') ? 13.9 : 8.6;
      const target = project(view,[x,height,z]);
      expect(pick(view,pins,target),ref+' at '+tilt).toBe(ref);
    }
  }
});
it('allows a near miss within 40 CSS pixels and never steals a nearer terminal',()=>{
  const pair = terminals(v8).filter(pin=>pin.group==='J1');
  const [x,y] = project(startView,pair[0]!.at);
  expect(pick(startView,pair,[x,y-39])).toBe('J1.1');
  expect(pick(startView,pair,[x,y-41])).toBeNull();
  expect(pick(startView,pair,project(startView,pair[1]!.at))).toBe('J1.2');
});
