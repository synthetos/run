/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import { boardBuild } from '../../../settings/defs.ts';
import { numberWords } from '../../../settings/units.ts';
import { plannedDrafts } from '../../../settings/editGate.ts';
import { numberInput } from '../../numberField.ts';
import type { Editor } from './editor.ts';
import { Picks } from './NumberEntry.tsx';
import { externalSteps, outsideDraft, rememberOutside, pulses, axisLimit } from './scaling.ts';
import type { Motor } from './types.ts';

interface Props {editor:Editor; motor:Motor}

function Rates({editor,motor}:Props) {
  const {board,values,read,inches}=editor;
  const axis=board.axes.find(a=>a.value===values[motor.keys.axis]);
  const current=pulses(values,motor);
  if(!axis || !current)return null;
  const old=read[motor.keys.axis]===axis.value?pulses(read,motor):null;
  const speed=values[axis.keys.speed];
  const cap=editor.view.readout.settingsUnit===0 ? null : axisLimit(editor,axis,boardBuild(editor.view));
  return <>
    <small><strong>{numberWords(current)}</strong> steps per {axis.turns?'°':inches?'in':'mm'}
      {old && old!==current && ', now '+numberWords(old)}</small>
    {cap!==null && <p>{axis.name} can reach <b>{numberWords(cap)} mm/min.</b> It is set to {numberWords(Number(speed))}.</p>}
  </>;
}

function onBoardChoices(editor:Editor, micro:string) {
  const def=editor.defs.tokens.get(micro);
  const allowed=def?.write?.hwAllowed;
  return def?.values?.filter(o=>!allowed||allowed.includes(o.value)) ?? [];
}

export function Microsteps({editor,motor}:Props) {
  const {board,values}=editor;
  const driver=board.driver!;
  const angle=motor.keys.angle!;
  const micro=motor.keys.micro!;
  const epoch=editor.view.message?.snapshot.epoch;
  const choice=outsideDraft(editor.draft)?.get(angle);
  const saved=choice && choice.epoch===epoch ? choice : undefined;
  const [outside,setOutside]=useState(!!saved);
  const [picked,setPicked]=useState<number>();
  const physical=saved?.physical ?? picked ?? Number(values[angle]);
  const disabled=!editor.editable(angle)||!editor.editable(micro);
  const options=onBoardChoices(editor,micro);
  function save(n:number,divisor:number) {
    const pair=externalSteps(driver,n,divisor);
    if(!pair || !editor.change({[angle]:pair.angle,[micro]:pair.micro}))return false;
    rememberOutside(plannedDrafts(editor.view),angle,{previousMicro:saved?.previousMicro ?? Number(values[micro]),physical:n,divisor,epoch});
    return true;
  }
  function onboard() {
    if(saved && !editor.change({[angle]:saved.physical,[micro]:saved.previousMicro}))return;
    setPicked(undefined);
    setOutside(false);
  }
  return <>
    <div class="bs-driver"><h3>Microsteps</h3>
      <div class="bs-picks">
        <button type="button" aria-pressed={!outside} disabled={disabled} onClick={onboard}>On the board</button>
        <button type="button" aria-pressed={outside} disabled={disabled} onClick={()=>setOutside(true)}>Outside driver</button>
      </div>
    </div>
    {outside ? <div class="bs-divisor">1 / <input aria-label="Outside microsteps"
      disabled={disabled} {...numberInput({value:saved?.divisor,save:n=>save(physical,n)})} type="text" inputmode="numeric"/>
      {saved && <Rates {...{editor,motor}}/>}</div> :
      <Picks editor={editor} token={micro} label="Microsteps" options={options.map(o=>[o.value,o.value===1?'1':'1/'+o.value])}/>}
    <h3>Step angle</h3>
    {outside ? <div class="bs-picks">{driver.outsideAngles.map(n=>
      <button key={n} type="button" disabled={disabled} aria-pressed={physical===n}
        onClick={()=>saved?save(n,saved.divisor):setPicked(n)}>{n}°</button>)}</div> :
      <Picks editor={editor} token={angle} label="Step angle" options={driver.angles.map(n=>[n,n+'°'])}/>}
  </>;
}
