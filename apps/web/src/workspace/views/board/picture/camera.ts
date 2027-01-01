import type { View } from './scene3d.ts';

type XY = [number,number];
type Move = (update: (view:View) => View) => void;

function gap(points: Map<number, XY>) {
  const [a,b] = points.values();
  return a && b ? Math.hypot(a[0]-b[0],a[1]-b[1]) : 0;
}

export function camera(canvas:HTMLCanvasElement, move:Move, choose:(xy:XY)=>void, signal:AbortSignal) {
  const pointers = new Map<number,XY>();
  let start: XY | null = null;
  const zoom = (scale:number) => move(v=>({...v,zoom:Math.max(.6,Math.min(2.3,v.zoom*scale))}));
  const turn = (x:number,y:number) => move(v=>({...v,yaw:v.yaw+x*.008,tilt:Math.min(1.55,Math.max(.25,v.tilt+y*.008))}));
  canvas.addEventListener('pointerdown',e=>{
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,[e.clientX,e.clientY]);
    start = pointers.size === 1 ? [e.clientX,e.clientY] : null;
  },{signal});
  canvas.addEventListener('pointermove',e=>{
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    if (start && Math.hypot(e.clientX-start[0],e.clientY-start[1]) < 5) return;
    start = null;
    const old = gap(pointers);
    pointers.set(e.pointerId,[e.clientX,e.clientY]);
    if (pointers.size === 1) turn(e.clientX-prev[0],e.clientY-prev[1]);
    else if (old > 0) zoom(gap(pointers)/old);
  },{signal});
  canvas.addEventListener('pointerup',e=>{
    if (pointers.delete(e.pointerId) && start) choose([e.offsetX,e.offsetY]);
    start = null;
  },{signal});
  canvas.addEventListener('lostpointercapture',e=>{pointers.delete(e.pointerId); start=null;},{signal});
  canvas.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(-e.deltaY*.0015));},{passive:false,signal});
  canvas.addEventListener('keydown',e=>{
    switch(e.key) {
      case 'ArrowLeft': turn(-15,0); break;
      case 'ArrowRight': turn(15,0); break;
      case 'ArrowUp': turn(0,-15); break;
      case 'ArrowDown': turn(0,15); break;
      case '+': case '=': zoom(1.1); break;
      case '-': zoom(1/1.1); break;
      default: return;
    }
    e.preventDefault();
  },{signal});
}
