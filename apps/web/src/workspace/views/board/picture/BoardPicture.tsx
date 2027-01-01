/** @jsxImportSource preact */
import { useEffect, useId, useState } from 'preact/hooks';
import type { SettingValue } from '@synthetos/schema';
import { AXIS_NAMES, type PinInfo } from '../../../boardFacts.ts';
import type { BoardPicture as Drawing, Box, Connector, Terminal } from './types.ts';

type Viewer = typeof import('./Board3D.tsx').Board3D;

function LoadViewer(props: Parameters<Viewer>[0]) {
  const [Viewer,setViewer] = useState<Viewer | null>(null);
  useEffect(()=>{
    let active = true;
    void import('./Board3D.tsx').then(module=>{
      if (active) setViewer(()=>module.Board3D);
    },()=>{if (active) props.fallback('loadFailed');});
    return ()=>{active=false;};
  },[]);
  return Viewer ? <Viewer {...props}/> : null;
}

interface Props {
  drawing: Drawing;
  pins: readonly PinInfo[];
  settings: Readonly<Record<string, SettingValue>>;
  selected: string | null;
  onSelect(ref: string | null): void;
}

function rect([x,y,width,height]: Box) { return {x,y,width,height,rx:9}; }

function extent(c: Connector, pad = 6): Box {
  const first = c.pins[0]!.hit;
  const last = c.pins[c.pins.length-1]!.hit;
  return [first[0]-pad,first[1]-pad,last[0]+last[2]-first[0]+2*pad,last[1]+last[3]-first[1]+2*pad];
}

export function tipPlace(drawing: Drawing, ref: string) {
  return drawing.connectors.flatMap(c => c.pins).find(p => p.ref === ref)!;
}

function useNarrow() {
  const [narrow,set] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 1000px)');
    const sync = () => set(query.matches);
    sync();
    query.addEventListener('change',sync);
    return () => query.removeEventListener('change',sync);
  },[]);
  return narrow;
}

export function axisLetter(c: Connector, settings: Props['settings']) {
  const axis = c.axisKey && settings[c.axisKey];
  const letter = typeof axis === 'number' ? AXIS_NAMES[axis] : undefined;
  return letter;
}

function Highlight({drawing,c,id,failed}: {failed: boolean; drawing: Drawing; c: Connector; id: string}) {
  const boxes = c.driver ? [extent(c),c.driver] : [extent(c)];
  const size = {width:drawing.width,height:drawing.height};
  return <g pointer-events="none">
    <mask id={id}>
      {failed ? <rect {...rect(drawing.outline)} fill="white" /> : <image href={drawing.image} {...size}/>}
    </mask>
    <mask id={id+'-cut'} class="bp-cut">
      <rect {...size} fill="white" />
      {boxes.map(box => <rect key={box[0]} {...rect(box)} fill="black" />)}
    </mask>
    <g mask={'url(#'+id+')'}>
      <rect {...size} mask={'url(#'+id+'-cut)'} class="bp-dim" />
    </g>
    {boxes.map(box => <rect key={box[0]} {...rect(box)} class="bp-mark" />)}
  </g>;
}

function nearest(c: Connector, event: MouseEvent) {
  const matrix = (event.currentTarget as SVGElement).ownerSVGElement?.getScreenCTM();
  if (!matrix) return;
  const point = new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
  const distance = (p: Terminal) => Math.hypot(p.x-point.x,p.y-point.y);
  return c.pins.reduce((a,b) => distance(a) <= distance(b) ? a : b).ref;
}

interface Tip { name: string; detail: string; x: number; y: number; above: boolean }

function tip(node: SVGElement, pin: Terminal, detail: string): Tip {
  const svg = node.ownerSVGElement!;
  const box = svg.parentElement!.getBoundingClientRect();
  const center = new DOMPoint(pin.x,pin.y).matrixTransform(svg.getScreenCTM()!);
  const hit = node.getBoundingClientRect();
  const above = center.y > box.top+box.height/2;
  return {name:pin.name, detail, x:center.x-box.left, y:(above ? hit.top-6 : hit.bottom+6)-box.top, above};
}

const fallbackMessage = {
  top: '', loading: '', '3d': '',
  unavailable: "The 3D board can't be shown in this browser.",
  loadFailed: "The 3D board didn't load.",
};

function useBoardMode() {
  const [mode,setMode] = useState<keyof typeof fallbackMessage>('top');
  const turning = mode === 'loading' || mode === '3d';
  const [slow,setSlow] = useState(false);
  useEffect(()=>{
    if (mode !== 'loading') return;
    const timer = setTimeout(()=>setSlow(true),2000);
    return ()=>clearTimeout(timer);
  },[mode]);
  function toggle() {
    setSlow(false);
    setMode(turning?'top':'loading');
  }
  const message = mode==='loading' && slow ? 'Loading the 3D board…' : fallbackMessage[mode];
  return { mode, setMode, turning, toggle, message, label: turning ? "From above" : "Turn in 3D" };
}

export function BoardPicture({drawing,pins,settings,selected,onSelect}: Props) {
  const { mode, setMode, turning, toggle, message, label } = useBoardMode();
  const [failed,setFailed] = useState(false);
  const [hint,show] = useState<Tip | null>(null);
  const mask = useId();
  const narrow = useNarrow();
  const current = drawing.connectors.find(c => c.pins.some(p => p.ref === selected));
  const close = narrow && current;
  const view = close ? extent(close,14) : [0,-84,drawing.width,drawing.height+170];
  const choose = (ref: string | null) => {show(null);onSelect(ref);};
  function terminal(c: Connector, p: Terminal) {
    const detail = pins.find(i => i.ref === p.ref)!.function;
    const hover = (node: SVGElement) => { if (!narrow) show(tip(node,tipPlace(drawing,p.ref),detail)); };
    return <g key={p.ref} role="button" class="bp-terminal" data-pin={p.ref}
      aria-label={c.label+': '+p.name} aria-pressed={p.ref===selected} tabIndex={0}
      onPointerEnter={e => { if(e.pointerType==='mouse') hover(e.currentTarget); }} onPointerLeave={() => show(null)}
      onFocus={e => hover(e.currentTarget)} onBlur={() => show(null)}
      onClick={() => choose(p.ref)}
      onKeyDown={e => {
        if(e.key==='Enter' || e.key===' '){e.preventDefault();choose(p.ref);}
        if(e.key==='Escape') show(null);
      }}>
      <rect {...rect(p.hit)} />
      <circle cx={p.x} cy={p.y} r={18} />
    </g>;
  }
  return <>
    {!close || turning ? <button type="button" class="small bp-turn" onClick={() => {
      show(null);
      toggle();
    }}>{label}</button> : null}
    {message && <span class="bp-unavailable" role="status">{message}</span>}
    {turning && <LoadViewer drawing={drawing} selected={selected} select={choose} fallback={setMode} onReady={()=>{show(null);setMode('3d');}}/>}
    {mode!=='3d' && <div class={'bp-face'+(close?' bp-near':'')} data-picture={failed?'fallback':'render'}>
    <svg viewBox={view.join(' ')} role="group" aria-label={drawing.label}>
      {failed ? <rect {...rect(drawing.outline)} class="bp-outline" /> :
        <image href={drawing.image} width={drawing.width} height={drawing.height} onError={() => setFailed(true)} />}
      {current && <Highlight drawing={drawing} c={current} id={mask} failed={failed}/>}
      {drawing.connectors.map(c => {
        if(close && c!==close) return null;
        const [left,,width] = extent(c);
        const axis = axisLetter(c, settings);
        return <g key={c.id} data-connector={c.id}>
          {!close && <text x={left+width/2} y={c.above ? -22 : drawing.height+58}
            class={current===c?'bp-active':''}>{narrow ? c.id : c.label + (axis ? ' · '+axis : '')}</text>}
          {c.driver && <rect {...rect(c.driver)} class="bp-driver" onClick={() => choose(c.pins[0]!.ref)} />}
          <rect {...rect(extent(c,9))} class="bp-target" onClick={e => choose(nearest(c,e) ?? null)} />
          {c.pins.map(p => terminal(c,p))}
        </g>;
      })}
    </svg>
    {hint && <div class="bp-tip" role="tooltip" style={{left:'clamp(105px,'+hint.x+'px,100% - 105px)',top:hint.y+'px',transform:'translate(-50%,'+(hint.above?'-100%':'0')+')'}}>
      <strong>{hint.name}</strong> {hint.detail}
    </div>}
    {close && <button type="button" class="small bp-whole" onClick={e => {
      const pin = e.currentTarget.parentElement?.querySelector<SVGElement>('[aria-pressed="true"]');
      choose(null);
      if (e.detail === 0) requestAnimationFrame(() => pin?.focus());
    }}>Whole board</button>}
  </div>}
  </>;
}
