/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import { numberInput } from '../../numberField.ts';
import { numberWords } from '../../../settings/units.ts';
import { Microsteps } from './Microsteps.tsx';
import { CustomDrive } from './CustomDrive.tsx';
import { customMotors, motorTravel } from './scaling.ts';
import { AxisPanel } from './AxisPanel.tsx';
import { setAxis, takeAway } from './changes.ts';
import { drives, travelPerTurn } from './drives.ts';
import type { Editor } from './editor.ts';
import { NumberEntry, Picks } from './NumberEntry.tsx';
import { partners } from './parts.ts';
import { TurnPicture } from './TurnPicture.tsx';
import type { Axis, Motor } from './types.ts';

interface Props {editor:Editor; motor:Motor}

function Fine({editor,motor,close}: Props & {close:()=>void}) {
  const {board,defs} = editor;
  const rows = ['direction','micro','angle','power'] as const;
  return <>
    {rows.map(role=>{
      if(customMotors() && board.driver && motor.keys.angle && motor.keys.micro) {
        if(role==='angle')return null;
        if(role==='micro')return <Microsteps key={motor.id} {...{editor,motor}}/>;
      }
      const token = motor.keys[role];
      if (!token) return null;
      const title = board.shortNames[role]!;
      const def = defs.tokens.get(token);
      const options = role==='angle' ? [[1.8,'1.8°'],[0.9,'0.9°']] as const :
        def?.values?.filter(o=>role!=='power'||o.value!==board.power.off)
        .filter(o=>role!=='micro'||!def.write?.hwAllowed||def.write.hwAllowed.includes(o.value))
        .map(o=>[o.value,role==='micro' ? (o.value===1?'1':'1/'+o.value) : board.shortValues[role]?.[o.value]??o.label] as const);
      return <div key={role}><h3>{title}</h3>
        {options ? <Picks {...{editor,token,options,label:title}}/> :
          <NumberEntry {...{editor,token,label:title,unit:'°'}}/>}</div>;
    })}
    <div class="bs-away"><button type="button" disabled={!editor.editable(motor.keys.power)}
      onClick={()=>{if(editor.change(takeAway(board,{kind:'motor',item:motor}))) close();}}>Take away</button>
      Sets {motor.name} to never powered.</div>
  </>;
}

function Drive({editor,axis,token}: {editor:Editor;axis:Axis;token:string}) {
  const [pitch,setPitch] = useState<number>(drives.pitch);
  const travel = editor.values[token];
  const belt = !axis.turns && drives.teeth.some(t=>t*pitch===travel);
  const pick = (value:number|null,text:string) => <button type="button" key={text} aria-pressed={value===travel}
    disabled={value===null || !editor.editable(token)} onClick={()=>value!==null && editor.change({[token]:value})}>{text}</button>;
  return <>
    {typeof travel==='number' && (axis.turns||!editor.inches) && <TurnPicture {...{axis,travel,belt}}/>}
    {axis.turns ? <div class="bs-drive">Gear {drives.ratios.map(ratio=>pick(travelPerTurn({kind:'gear',ratio}),ratio+' : 1'))}</div> :
      !editor.inches && <>
        <div class="bs-drive"><span>Screw</span>{drives.screws.map(n=>pick(n,String(n)))} mm</div>
        <div class="bs-drive"><span>Belt</span>{drives.teeth.map(teeth=>pick(travelPerTurn({kind:'belt',pitch,teeth}),String(teeth)))}
          teeth of <input aria-label="Belt pitch" disabled={!editor.editable(token)}
            {...numberInput({value:pitch,save:n=>{if(n<=0)return false;setPitch(n);return true;}})} type="text" inputmode="decimal"/> mm</div>
      </>}
  </>;
}

function travelUnit(axis:Axis|undefined,inches:boolean) {
  return axis?.turns?'°':inches?'in':'mm';
}

function Main({editor,motor,axis}: Props & {axis:Axis|undefined}) {
  const {board,values} = editor;
  const token = motor.keys.travel;
  const others = partners(board,values,motor);
  const odd = others.find(p=>p.keys.travel && token && values[p.keys.travel]!==values[token]);
  const otherTravel = odd?.keys.travel && values[odd.keys.travel];
  const original = board.axes.find(a=>a.value===editor.read[motor.keys.axis]);
  const previousUnit = travelUnit(original,editor.inches);
  const unit = travelUnit(axis,editor.inches);
  return <>
    <h3>What does it move?</h3>
    <div class="bs-axes">{[false,true].map(turns=>{
      const list = board.axes.filter(a=>a.turns===turns);
      return list.length>0 && <div key={String(turns)}>{list.map(a=><button type="button" key={a.name}
        aria-pressed={axis===a} disabled={!editor.editable(motor.keys.axis) || !editor.editable(a.keys.mode)}
        onClick={()=>editor.change(setAxis(board,values,motor,a))}>{a.name}</button>)}<small>{turns?'turns':'straight'}</small></div>;
    })}</div>
    {axis && others.length>0 && <p>Moves {axis.name} together with {others.map(o=>o.name).join(' and ')}.</p>}
    {odd && typeof otherTravel==='number' && token && <p class="bs-match">{odd.name} · {numberWords(otherTravel)} {unit} per turn. <button type="button"
      disabled={!editor.editable(token)} onClick={()=>editor.change({[token]:otherTravel})}>Use the same</button></p>}
    {axis && token && <><h3>One turn of the motor</h3><NumberEntry {...{editor,token,unit,previousUnit}} label="Travel for one turn"/>
      {customMotors() && !axis.turns ? <CustomDrive key={token} {...{editor,axis,token}}/> : <Drive {...{editor,axis,token}}/>}</>}
  </>;
}

function displayEditor(editor:Editor) {
  const {board,inches,read,values,view}=editor;
  const unit=view.readout.settingsUnit;
  if (!customMotors() || unit==null || (unit===1 && !inches)) return editor;
  const original=motorTravel(board,read,unit,inches);
  const current=motorTravel(board,values,unit,inches);
  const pending=motorTravel(board,values,1,inches);
  const shown={...current};
  for (const {keys} of board.motors) {
    const k=keys.travel;
    if (k && k in editor.draft && typeof pending[k]==='number')shown[k]=pending[k];
  }
  return {...editor,read:original,values:shown};
}

export function MotorPanel(props: Props & {close:()=>void}) {
  props={...props,editor:displayEditor(props.editor)};
  const {editor,motor} = props;
  const [tab,setTab] = useState(0);
  const axis = editor.board.axes.find(a=>a.value===editor.values[motor.keys.axis]);
  return <>
    <div class="bs-tabs">{['Motor','Fine settings',axis && axis.name+' axis'].map((label,i)=>label &&
      <button type="button" key={i} aria-pressed={tab===i} onClick={()=>setTab(i)}>{label}</button>)}</div>
    {tab===1 ? <Fine {...props}/> : tab===2 && axis ? <AxisPanel {...{editor,axis}}/> : <Main {...props} axis={axis}/>}
  </>;
}
