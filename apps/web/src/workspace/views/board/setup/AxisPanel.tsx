/** @jsxImportSource preact */
import type { Axis } from './types.ts';
import type { Editor } from './editor.ts';
import { NumberEntry, Picks } from './NumberEntry.tsx';
import { numberWords } from '../../../settings/units.ts';

function Span({editor,axis}: {editor:Editor;axis:Axis}) {
  const {values,board} = editor;
  const start = values[axis.keys.from], end = values[axis.keys.to];
  const {homing,limit,both,probe} = board.modes;
  const marks = board.inputs.filter(i=>i.axis===axis.name).map(i=>{
    const mode = values[i.key];
    const home = mode === homing || mode === both;
    const name = home ? 'homes here' : mode === probe ? 'probe' : mode === limit ? 'limit' : '';
    return <text key={i.id} x={i.end==='min'?12:288} y="15" text-anchor={i.end==='min'?'start':'end'}
      fill={home?'var(--blue)':'currentColor'}>{name}</text>;
  });
  return <svg class="bs-turn" viewBox="0 0 300 54">{marks}
    <path d="M12 30H288M12 22v16M288 22v16"/>
    {typeof start==='number' && typeof end==='number' && end>start &&
      <text x="150" y="50" text-anchor="middle">{numberWords(end-start)} {editor.inches?'in':'mm'} long</text>}
  </svg>;
}

export function AxisPanel({editor,axis}: {editor:Editor;axis:Axis}) {
  const {keys} = axis;
  const {normal,radius,off} = editor.board.axisModes;
  const length = editor.inches ? 'in' : 'mm';
  const field = (token:string,label:string,unit=length) => <div><h3>{label}</h3><NumberEntry {...{editor,token,label,unit}}/></div>;
  return <>
    {axis.turns ? <><h3>Axis</h3><Picks editor={editor} token={keys.mode} label="Axis"
      options={radius===undefined ? [[normal,'Degrees'],[off,'Off']] : [[normal,'Degrees'],[radius,'By radius'],[off,'Off']]}/>
      {keys.radius && radius!==undefined && editor.values[keys.mode]===radius && field(keys.radius,'Radius')}</> :
      <><Span editor={editor} axis={axis}/><div class="bs-two">{field(keys.from,'Starts at')}{field(keys.to,'Ends at')}</div></>}
    {field(keys.speed,'Top speed',(axis.turns?'°':length)+'/min')}
  </>;
}
