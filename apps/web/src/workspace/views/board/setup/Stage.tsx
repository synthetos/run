/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Editor } from './editor.ts';
import type { Motor } from './types.ts';
import { selectedMachine } from '../../../library.ts';
import { pendingPlan } from '../../../settings/pending.ts';
import { useFlatDrag } from './scene/flatDrag.ts';
import { items, freePlaces, partners } from './parts.ts';

export interface StageProps {
  busy:(dragging:boolean)=>void;
  icons:(icons:Partial<Record<import('./types.ts').Part['kind'],string>>)=>void;
  id:string;
  select:(id:string)=>void;
  editor:Editor;
  motor:Motor|undefined;
  choose:(m:Motor)=>void;
  place:(kind:import('./types.ts').Part['kind'],id:string)=>void;
}

type Scene = typeof import('./scene/Scene.tsx').Scene;
export function Stage(props:StageProps) {
  const stage = useRef<HTMLDivElement>(null);
  const [shown,setShown] = useState(false);
  useEffect(()=>{
    const screen = stage.current?.closest<HTMLElement>('[data-screen=board]');
    const update = ()=>setShown(!screen?.hidden);
    update();
    if (!screen) return;
    const observer = new MutationObserver(update);
    observer.observe(screen,{attributeFilter:['hidden']});
    return ()=>observer.disconnect();
  },[]);
  const [Room,setRoom]=useState<Scene|null>(null);
  const [ready,setReady]=useState(false);
  useEffect(()=>{
    if (!shown) {
      setRoom(null);
      setReady(false);
      return;
    }
    let live=true;
    void import('./scene/Scene.tsx').then(m=>{if(live)setRoom(()=>m.Scene);},()=>{});
    return ()=>{live=false;};
  },[shown]);
  return <div ref={stage} class="viewer bs-stage" data-3d={ready} data-selected={!!props.motor} data-port-selected={!!props.id && props.id!=='motor' && !props.motor}>
    {Room && <Room {...props} ready={()=>setReady(true)} fail={()=>{setRoom(null);setReady(false);}}/>}
    {!ready && <FlatStage {...props}/>}
  </div>;
}

function FlatStage({editor,motor,choose,id,select,place,busy}:StageProps) {
  const {face,held}=useFlatDrag(place,busy);
  const {kind,over}=held ?? {};
  const {board,picture,values} = editor;
  const [tip,setTip] = useState<string|null>(null);
  const shared = motor ? partners(board,values,motor) : [];
  const free = freePlaces(board,values,'motor');
  const coolant = selectedMachine.value?.coolant;
  const ports = items(board,values,{fresh:id,coolant:!!coolant && coolant!=='none'}).filter(p=>p.kind!=='motor');
  const targets=kind && kind!=='motor' ? freePlaces(board,values,kind) : [];
  const destination = (kind==='motor' ? free : targets).find(item=>item.id===over);
  return <div ref={face} class="bs-flat" data-selected={!!motor} data-ports={ports.length>0} data-port-selected={!!id && id!=='motor' && !motor}>
    {held && <span aria-hidden="true" class={'bs-held bs-'+held.kind} style={{left:held.left+'px',top:held.top+'px'}}/>}
    {destination && <strong class="bs-target">{destination.name}</strong>}
    <div class="bs-drawing">
            {targets.length ? <div class="bs-ports">{targets.map(target=>
        <button type="button" data-flat-kind={kind} data-flat-place={target.id} data-over={over===target.id}
          key={target.id} onClick={()=>place(kind!,target.id)}>{target.name}</button>)}</div> :
        <Connections {...{editor,id,select,ports}}/>}
      <img src={picture.image} alt={picture.label}/>
      {board.motors.map(m=>{
        const pins = picture.connectors.find(c=>c.id===m.connector)?.pins;
        if (!pins?.length) return null;
        const first = pins[0]!, last = pins[pins.length-1]!;
        return <button type="button" class="bs-coil" key={m.connector} aria-label={m.name+' terminals'}
          style={{left:(first.x+last.x)*50/picture.width+'%',top:first.y*100/picture.height+'%'}}
          onClick={()=>setTip(tip===m.id?null:m.id)} onBlur={()=>setTip(null)}
          onKeyDown={e=>{if(e.key==='Escape')setTip(null);}} aria-expanded={tip===m.id}>
          <span role="tooltip">{picture.motorNote}</span></button>;
      })}
      {board.motors.map(m=>{
        const axis = board.axes.find(a=>a.value===values[m.keys.axis]);
        const empty = free.some(p=>p.id===m.id);
        const active = typeof values[m.keys.power]==='number' && !empty;
        // Preserve the spacing of the four targets when the image shrinks below label width.
        const left = 'calc(50% + ' + m.spot[0] / 114 + ' * max(100%, 154px))';
        return <button type="button" key={m.id} aria-label={m.name}
          data-flat-kind="motor" data-flat-place={empty && (!kind || kind==='motor') ? m.id : undefined} data-over={destination?.id===m.id}
          class={empty?'bs-empty':''} disabled={!active && !(empty && editor.editable(m.keys.power))}
          aria-pressed={m===motor} data-partner={shared.includes(m)} style={{left}}
          onClick={()=>choose(m)}>
          {active ? <><span class="bs-leads"/><span class="bs-motor"/></> : empty?'＋':'–'}
          <b data-short={empty ? m.connector : undefined}>{active && axis ? axis.name : m.name}</b>
        </button>;
      })}
    </div>
  </div>;
}

function Connections({editor,id,select,ports}:{
  editor:Editor;id:string;select:(id:string)=>void;
  ports:Exclude<ReturnType<typeof items>[number],{kind:'motor'}>[];
}) {
  const {board,picture} = editor;
  const pins = picture.connectors.flatMap(c=>c.pins);
  const plan = pendingPlan(editor.view);
  const refused = new Set(plan && !plan.ok ? plan.refused.map(issue=>issue.key) : []);
  return <>
      <svg class="bs-wires" aria-hidden="true">
        {ports.map(({item},i)=>{
          if (!('pin' in item)) return null;
          const pin = pins.find(p=>p.ref===item.pin);
          return pin && <line key={item.id} x1={(i+.5)*100/ports.length+'%'} y1="0"
            x2={pin.x*100/picture.width+'%'} y2={pin.y*100/picture.height+'%'}/>;
        })}
      </svg>
      <div class="bs-ports">{ports.map(({kind,item})=>{
        const input = 'key' in item;
        const conflict = input && board.inputs.some(i=>i.axis===item.axis && refused.has(i.key));
        return <button style={{width:100/ports.length+'%'}} key={item.id} type="button" aria-pressed={id===item.id}
          data-refused={conflict} onClick={()=>select(item.id)}>
          {item.name}<span class={'bs-'+kind}/></button>;
      })}</div>
  </>;
}
