/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks';
import { isSoftwareRenderer, rendererName } from '../../../../preview/rendererKind.ts';
import { boardMesh } from './boardMesh.ts';
import { renderer } from './boardGL.ts';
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

function fit(canvas:HTMLCanvasElement) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const scale = Math.min(2,window.devicePixelRatio);
  canvas.width = Math.round(width*scale);
  canvas.height = Math.round(height*scale);
  return {width,height};
}

export function Board3D({drawing,selected,select,fallback,onReady}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view,move] = useState(startView);
  const [hover,point] = useState<string|null>(null);
  const [ready,setReady] = useState(false);
  const scene = useRef<ReturnType<typeof renderer> | null>(null);
  const pins = terminals(drawing);
  const callbacks = useRef({select,fallback,view});
  callbacks.current = {select,fallback,view};
  useEffect(()=>{
    const el = canvas.current!;
    const gl = el.getContext('webgl2',{antialias:true,alpha:true});
    if (!gl) { callbacks.current.fallback('unavailable');return; }
    const release = () => {
      if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
    if (isSoftwareRenderer(rendererName(gl))) {
      release();
      callbacks.current.fallback('unavailable');
      return;
    }
    const request = new AbortController();
    const {signal} = request;
    const fail = () => { if (!signal.aborted) callbacks.current.fallback('loadFailed'); };
    el.addEventListener('webglcontextlost',fail,{signal});
    const observer = new ResizeObserver(()=>{
      const size = fit(el);
      move(v=>({...v,...size}));
    });
    observer.observe(el);
    camera(el,move,xy=>{
      const ref = pick(callbacks.current.view,terminals(drawing),xy);
      if (ref) callbacks.current.select(ref);
    },signal);
    void boardMesh(drawing,signal).then(mesh=>{
      if (signal.aborted) return;
      scene.current = renderer(gl,drawing,mesh);
      setReady(true);
      onReady();
    }).catch(fail);
    return ()=>{
      request.abort();
      observer.disconnect();
      scene.current?.dispose();
      scene.current=null;
      release();
    };
  },[drawing]);
  useEffect(()=>{ if (ready) canvas.current?.focus({preventScroll:true}); },[ready]);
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
