/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import type { Editor } from './editor.ts';
import type { Motor } from './types.ts';
import { selectedMachine } from '../../../library.ts';
import { pendingPlan } from '../../../settings/pending.ts';
import { items, freePlaces, partners } from './parts.ts';

export function Stage({editor,motor,choose,id,select}: {id:string;select:(id:string)=>void;editor:Editor; motor:Motor|undefined; choose:(m:Motor)=>void}) {
  const {board,picture,values} = editor;
  const [tip,setTip] = useState<string|null>(null);
  const shared = motor ? partners(board,values,motor) : [];
  const free = freePlaces(board,values,'motor');
  const coolant = selectedMachine.value?.coolant;
  const ports = items(board,values,{fresh:id,coolant:!!coolant && coolant!=='none'}).filter(p=>p.kind!=='motor');
  return <div class="viewer bs-stage" data-selected={!!motor} data-ports={ports.length>0} data-port-selected={!!id && !motor}>
    <div class="bs-drawing">
      <Connections {...{editor,id,select,ports}}/>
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
        return <button type="button" key={m.id} aria-label={m.name}
          class={empty?'bs-empty':''} disabled={!active && !(empty && editor.editable(m.keys.power))}
          aria-pressed={m===motor||shared.includes(m)} style={{left:50+m.spot[0]/1.14+'%'}}
          onClick={()=>choose(m)}>
          {active ? <><span class="bs-leads"/><span class="bs-motor"/></> : empty?'＋':'–'}
          <b>{active && axis ? axis.name : m.name}</b>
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
