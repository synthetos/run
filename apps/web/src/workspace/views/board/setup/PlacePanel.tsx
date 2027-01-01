/** @jsxImportSource preact */
import type { Editor } from './editor.ts';
import type { Input } from './types.ts';
import { freePlaces } from './parts.ts';

export function PlacePanel({editor,kind,choose}: {editor:Editor;kind:'probe'|'switch';choose:(input:Input)=>void}) {
  const {board,values} = editor;
  const free = freePlaces(board,values,kind);
  return <div class="bs-ends">{board.axes.map(axis=>{
    const list = board.inputs.filter(i=>i.axis===axis.name && (kind==='switch'||i.probe)).reverse();
    if (!list.length) return null;
    return <div key={axis.name}><b>{axis.name}</b>{list.map(i=>
      <button key={i.id} type="button" aria-label={i.name} disabled={!free.some(p=>p.id===i.id)||!editor.editable(i.key)}
        onClick={()=>choose(i)}>{i.end}</button>)}</div>;
  })}</div>;
}
