/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks';
import { startBoard, type BoardScene } from './startBoard.ts';
import { camera } from './camera.ts';
import { pick, project, startView, terminals } from './scene3d.ts';
import type { BoardPicture } from './types.ts';

interface Props {
  drawing:BoardPicture;
  selected:string|null;
  select(ref:string|null):void;
  onReady():void;
  fallback(reason:'unavailable'|'loadFailed'):void;
}

export function Board3D({drawing,selected,select,fallback,onReady}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view,move] = useState(startView);
  const [hover,point] = useState<string|null>(null);
  const [ready,setReady] = useState(false);
  const scene = useRef<BoardScene | null>(null);
  const pins = terminals(drawing);
  const callbacks = useRef({select,fallback,view});
  callbacks.current = {select,fallback,view};
  useEffect(()=>{
    const el = canvas.current!;
    const dispose = startBoard(el,drawing,{
      fail:reason=>callbacks.current.fallback(reason),
      resize:size=>move(v=>({...v,...size})),
      controls:signal=>camera(el,move,xy=>{
        const ref = pick(callbacks.current.view,pins,xy);
        if (ref) callbacks.current.select(ref);
      },signal),
      ready:renderer=>{
        scene.current = renderer;
        setReady(true);
        onReady();
      },
    });
    return ()=>{ dispose?.();scene.current=null; };
  },[drawing]);
  useEffect(()=>{
    const el = canvas.current;
    if (ready && el?.closest('.board-canvas')?.querySelector('.bp-turn:focus')) el.focus({preventScroll:true});
  },[ready]);
  useEffect(()=>{ if (ready && view.width && view.height) scene.current?.draw(view); },[ready,view]);
  const pin = pins.find(p=>p.ref===(hover ?? selected));
  const [x,y] = pin ? project(view,pin.at) : [0,0];
  return <div class="bp-face bp-space" data-ready={ready}>
    <canvas ref={canvas} tabIndex={0}
      onPointerMove={e=>point(e.buttons ? null : pick(view,pins,[e.offsetX,e.offsetY]))}
      onPointerLeave={()=>point(null)} onPointerDown={()=>point(null)}
      onKeyDown={()=>point(null)} onWheel={()=>point(null)} aria-label={drawing.label+' in 3D. Arrow keys turn it.'}/>
    {ready && pin && <svg aria-hidden="true">
      {pins.filter(p=>p.group===pin.group).map(p=>{
        const [cx,cy] = project(view,p.at);
        return <circle key={p.ref} cx={cx} cy={cy} r={p===pin?10:5} class="bp-mark"/>;
      })}
      <text style={{fontSize:'15px'}} x={Math.min(view.width-28,Math.max(28,x))} y={y<34?y+28:y-18}>{pin.name}</text>
    </svg>}
  </div>;
}
