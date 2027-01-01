import { assemble } from '../src/workspace/views/board/setup/scene/assembly.ts';
import { expect, it } from 'vitest';
import { project, pick, startView, terminals } from '../src/workspace/views/board/picture/scene3d.ts';
import { settingsDefsFor } from '@synthetos/schema';
import { v8Setup } from '../src/workspace/views/board/setup/boards/tinygV8h.ts';
import { dragView, floor, connectorPins, room, setupView, nearest } from '../src/workspace/views/board/setup/scene/places.ts';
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

const a = {id:'a',name:'A',spot:[-32,71] as const};
const b = {id:'b',name:'B',spot:[-10.6,71] as const};
it('projects and unprojects a lifted part in CSS pixels',()=>{
  for(const view of [setupView(390,620), setupView(810,620), {...startView,yaw:0}]) {
    const point = room(view, ...project(view,[-32,14,63]),14);
    expect(point[0]).toBeCloseTo(-32);
    expect(point[2]).toBeCloseTo(63);
  }
});
it('hits only the closest offered place inside the approved reach',()=>{
  expect(nearest('motor',[a,b],[-20,14,63])).toBe(b);
  expect(nearest('motor',[a],[-17,14,63])).toBeUndefined();
  expect(nearest('motor',[],[-32,14,63])).toBeUndefined();
  expect(nearest('switch',[a],[-23,14,63])).toBeUndefined();
});

it('uses the board’s connectors and projects each place inside the phone close-up',()=>{
  const board=v8Setup(settingsDefsFor('tinyg-en')!)!;
  for(const item of [...board.motors,...board.inputs,board.spindle!,board.coolant!]){
    const pins=connectorPins(v8,item);
    if('connector' in item) expect(pins).toHaveLength(4);
    else if('pin' in item) expect(pins.map(p=>p.ref)).toEqual([item.pin]);
    else expect(pins.map(p=>p.ref)).toEqual(item.outputs);
    const view=setupView(350,130,item);
    const [x,y]=project(view,[item.spot[0],0,item.spot[1]]);
    expect(x>0 && x<350 && y>0 && y<130).toBe(true);
  }
});

it('selects every projected place at its centre and 40% towards either neighbour',()=>{
  const b=v8Setup(settingsDefsFor('tinyg-en')!)!;
  for(const [width,height] of [[1280,800],[1280,700],[390,844],[810,620],[700,520],[364,220]] as const){
    for(const [kind,places] of [['motor',b.motors],['switch',b.inputs],['probe',b.inputs.filter(i=>i.probe)],['spindle',[b.spindle!]],['coolant',[b.coolant!]]] as const){
      const view=dragView(width,height,kind);
      for(const item of places){
        const [x,z]=item.spot;
        const [left,top]=project(view,[x,floor,z]);
        const spacing=Math.min(kind==='motor'?22:13,...places.filter(p=>p!==item).map(p=>Math.abs(p.spot[0]-x)));
        const [next]=project(view,[x+spacing,floor,z]);
        for(const side of [-.4,0,.4]){
          const at=room(view,left+side*(next-left),top);
          expect(nearest<{spot:typeof item.spot}>(kind,places,at)).toBe(item);
        }
      }
    }
  }
});

it('keeps the lifted motor under the pointer until release, even over a free slot',()=>{
  const over = v8Setup(settingsDefsFor('tinyg-en')!)!.motors[0]!;
  const at: [number,number,number] = [over.spot[0]+4,14,over.spot[1]];
  const held = assemble(v8,[],{kind:'motor',at,over});
  const free = assemble(v8,[],{kind:'motor',at,over:undefined});
  expect(held.length).toBe(free.length);
  expect(held).toEqual(free);
  expect(assemble(v8,[{kind:'motor',item:over}]).length).toBeGreaterThan(held.length);
});

it('adds wires only when the switch has a connector in the drawing',()=>{
  const input = v8Setup(settingsDefsFor('tinyg-en')!)!.inputs[0]!;
  const wired = assemble(v8,[{kind:'switch',item:input}]);
  const missing = assemble(v8,[{kind:'switch',item:{...input,pin:'absent'}}]);
  expect(wired.length).toBeGreaterThan(missing.length);
});

it('keeps short-phone input places far enough apart for their names', () => {
  const board = v8Setup(settingsDefsFor('tinyg-en')!)!;
  for (const [width, height] of [[334,118],[349,138],[364,138],[364,198],[574,138]] as const) {
    for (const kind of ['switch','probe'] as const) {
      const view = dragView(width, height, kind);
      let previous = -Infinity;
      for (const {spot:[x,z]} of board.inputs) {
        const [left,top] = project(view,[x,floor,z]);
        expect(left-previous).toBeGreaterThanOrEqual(21);
        expect(left).toBeGreaterThan(12);
        expect(left).toBeLessThan(width-12);
        expect(top).toBeGreaterThan(34);
        expect(top).toBeLessThan(height-10);
        previous = left;
      }
    }
  }
});
