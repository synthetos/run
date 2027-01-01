/** @jsxImportSource preact */
import { selectedMachine } from '../../../library.ts';
import { coolantLabel } from '../../../coolant.ts';
import { numberWords } from '../../../settings/units.ts';
import { freePlaces,items } from './parts.ts';
import type { Editor } from './editor.ts';
import type { Part } from './types.ts';

function outputLabels({board,values}:Editor) {
  const coolant = selectedMachine.value?.coolant;
  const speed = board.spindle?.keys.cwHigh;
  const top = speed && values[speed];
  return {
    spindle:typeof top==='number'?'Up to '+numberWords(top)+' rpm':'',
    coolant:coolant && coolant!=='none'?coolantLabel(coolant):'None yet',
  };
}

function freeSlot({board,values,blocked}:Editor,kind:Part['kind']) {
  return !blocked && freePlaces(board,values,kind).length>0;
}

export function PartsPanel({editor,choose,icons,picking}: {picking?:boolean;icons?:Partial<Record<Part['kind'],string>>;editor:Editor;choose:(kind:Part['kind'])=>void}) {
  const {board,values} = editor;
  const all = items(board,values);
  const n = all.filter(p=>p.kind==='motor').length;
  const count = all.filter(p=>p.kind==='switch').length;
  const probe = all.find(p=>p.kind==='probe');
  const outputs = outputLabels(editor);
  const add = (kind:Part['kind'],name:string,fact:string,disabled=false)=>
    <button type="button" data-part={kind} data-fixed={kind==='probe' && !!probe} aria-pressed={kind==='motor' ? !!picking : undefined} disabled={disabled} onClick={()=>choose(kind)}>
      {icons?.[kind] ? <img draggable={false} src={icons[kind]} alt=""/> : <span class={'bs-'+kind} aria-hidden="true"/>}{name}<small>{fact}</small>
    </button>;
  return <>
    <h2>{n?'Your machine':'Add a part'}</h2>
    <p>{n ? 'Press a part on the board to change it.' : 'Drag it onto the board, or press it.'}</p>
    <div class="bs-parts">
      {add('motor','Stepper motor',(n===board.motors.length?'All':n+' of')+' '+board.motors.length+' in use', !freeSlot(editor,'motor'))}
      {board.inputs.length>0 && add('switch','Limit switch',count?count+' in use':'None yet',!freeSlot(editor,'switch'))}
      {board.inputs.some(i=>i.probe) && add('probe','Probe',probe?'On '+probe.item.name:'None yet',
        !probe && !freeSlot(editor,'probe'))}
      {board.spindle && add('spindle','Spindle',outputs.spindle)}
      {board.coolant && add('coolant','Coolant',outputs.coolant)}
    </div>
  </>;
}
