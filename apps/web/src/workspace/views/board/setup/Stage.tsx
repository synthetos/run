/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import type { Editor } from './editor.ts';
import type { Motor } from './types.ts';
import { freePlaces, partners } from './parts.ts';

export function Stage({editor,motor,choose}: {editor:Editor; motor:Motor|undefined; choose:(m:Motor)=>void}) {
  const {board,picture,values} = editor;
  const [tip,setTip] = useState<string|null>(null);
  const shared = motor ? partners(board,values,motor) : [];
  const free = freePlaces(board,values,'motor');
  return <div class="viewer bs-stage" data-selected={!!motor}>
    <div class="bs-drawing">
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
