import type { BoardPicture } from './types.ts';

export type Point = [number,number,number];
export const startView = { yaw:-0.35, tilt:0.95, zoom:1, width:800, height:600 };
export type View = typeof startView & {middle?:number; center?:number};

export function terminals(board: BoardPicture) {
  const [x,y,w,h] = board.outline;
  const { pixelsPerMm, motorOffset } = board.model;
  return board.connectors.flatMap(c => c.pins.map(pin => {
    const at: Point = [(pin.x-x-w/2)/pixelsPerMm, c.screwHeight, (pin.y+(c.motor ? motorOffset : 0)-y-h/2)/pixelsPerMm];
    return { ref:pin.ref, name:pin.name, group:c.id, at };
  }));
}

export function lens(view: View) {
  const size = 2.6*Math.min(view.width,view.height);
  return { x:size/view.width,y:size/view.height,distance:185/view.zoom };
}

// Same view transform as the vertex shader. Picking stays in CSS pixels.
export function project(view: View, [x,h,z]: Point): [number,number] {
  const {yaw,tilt,width,height} = view;
  x -= view.center ?? 0;
  z -= view.middle ?? 0;
  const u = x*Math.cos(yaw)+z*Math.sin(yaw);
  const d = z*Math.cos(yaw)-x*Math.sin(yaw);
  const v = h*Math.cos(tilt)-d*Math.sin(tilt);
  const l = lens(view);
  const far = l.distance-h*Math.sin(tilt)-d*Math.cos(tilt);
  return [width*(1+u*l.x/far)/2,height*(1-v*l.y/far)/2];
}

export function pick(view: View, pins: ReturnType<typeof terminals>, [x,y]: [number,number]) {
  let best = 40;
  let ref: string | null = null;
  for (const pin of pins) {
    const [u,v] = project(view,pin.at);
    const distance = Math.hypot(x-u,y-v);
    if (distance < best) { best = distance; ref = pin.ref; }
  }
  return ref;
}
