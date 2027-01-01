/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import { stepsPerUnit } from '../../../boardFacts.ts';
import { boardBuild } from '../../../settings/defs.ts';
import { numberWords } from '../../../settings/units.ts';
import { plannedDrafts } from '../../../settings/editGate.ts';
import { numberInput } from '../../numberField.ts';
import type { Editor } from './editor.ts';
import { Picks } from './NumberEntry.tsx';
import { uncertainAngle, externalSteps, outsideDraft, rememberOutside, pulses, axisLimit } from './scaling.ts';
import type { Motor } from './types.ts';

interface Props {editor:Editor; motor:Motor}

function Rates({editor,motor,turn}:Props & {turn:number|null}) {
  const {board,values,read,inches}=editor;
  const axis=board.axes.find(a=>a.value===values[motor.keys.axis]);
  const current=pulses(values,motor);
  if(!axis || !current)return null;
  const angle = motor.keys.angle!;
  const uncertain = uncertainAngle(board.driver!, Number(read[angle]));
  const approximate = uncertain && editor.draft[angle] === undefined;
  const rate = (n: number, estimate: boolean) =>
    estimate ? 'about ' + numberWords(Number(n.toPrecision(4))) : numberWords(n);
  const old=read[motor.keys.axis]===axis.value?pulses(read,motor):null;
  const speed=values[axis.keys.speed];
  const estimatedLimit = board.motors.some(({keys}) => keys.angle && values[keys.axis] === axis.value &&
    editor.draft[keys.angle] === undefined && uncertainAngle(board.driver!, Number(read[keys.angle])));
  const cap=editor.view.readout.settingsUnit===0 ? null : axisLimit(editor,axis,boardBuild(editor.view));
  return <>
    <small>{turn!==null && <>{rate(turn,approximate)} steps per turn<br/></>}<strong>{rate(current,approximate)}</strong> steps per {axis.turns?'°':inches?'in':'mm'}
      {old && rate(old,uncertain)!==rate(current,approximate) && ', now '+rate(old,uncertain)}</small>
    {cap!==null && <p>{axis.name} can reach <b>{rate(cap,estimatedLimit)} mm/min.</b> It is set to {numberWords(Number(speed))}.</p>}
  </>;
}

function onBoardChoices(editor:Editor, micro:string) {
  const def=editor.defs.tokens.get(micro);
  const allowed=def?.write?.hwAllowed;
  return def?.values?.filter(o=>!allowed||allowed.includes(o.value)) ?? [];
}

function useDriver(editor:Editor,motor:Motor) {
  const {board,values}=editor;
  const driver=board.driver!;
  const angle=motor.keys.angle!;
  const micro=motor.keys.micro!;
  const epoch=editor.view.message?.snapshot.epoch;
  const choice=outsideDraft(editor.draft)?.get(angle);
  const saved=choice && choice.epoch===epoch ? choice : undefined;
  const reported=Number(values[angle]);
  const unknown=Number.isFinite(reported) && !driver.outsideAngles.includes(reported);
  const [outside,setOutside]=useState(!!saved || unknown);
  const [picked,setPicked]=useState<number>();
  const physical=saved?.physical ?? picked ?? reported;
  const turn=stepsPerUnit(reported,Number(values[micro]),1);
  const disabled=!editor.editable(angle)||!editor.editable(micro);
  const [waiting,setWaiting]=useState<number>();
  function save(n:number,divisor:number) {
    const pair=externalSteps(driver,n,divisor);
    if(!pair || !editor.change({[angle]:pair.angle,[micro]:pair.micro},angle))return false;
    rememberOutside(plannedDrafts(editor.view),angle,{previousMicro:saved?.previousMicro ?? Number(values[micro]),physical:n,divisor,epoch});
    setWaiting(undefined);
    return true;
  }
  function enter(n:number) {
    if(driver.outsideAngles.includes(physical))return save(physical,n);
    if(!driver.outsideAngles.some(a=>externalSteps(driver,a,n)))return false;
    setWaiting(n);
    return true;
  }
  const divisor=saved?.divisor ?? waiting;
  function pick(n:number) {
    if(divisor===undefined)setPicked(n);
    else save(n,divisor);
  }
  function onboard() {
    if(saved && !editor.change({[angle]:saved.physical,[micro]:saved.previousMicro}))return;
    setPicked(undefined);
    setWaiting(undefined);
    setOutside(false);
  }
  return {outside,setOutside,physical,disabled,onboard,enter,pick,divisor,turn:saved?null:turn,showRates:!!saved || unknown};
}

export function Microsteps({editor,motor}:Props) {
  const driver=editor.board.driver!;
  const angle=motor.keys.angle!;
  const micro=motor.keys.micro!;
  const options=onBoardChoices(editor,micro);
  const {outside,setOutside,physical,disabled,onboard,enter,pick,divisor,turn,showRates}=useDriver(editor,motor);
  return <>
    <div class="bs-driver"><h3>Microsteps</h3>
      <div class="bs-picks">
        <button type="button" aria-pressed={!outside} disabled={disabled} onClick={onboard}>On the board</button>
        <button type="button" aria-pressed={outside} disabled={disabled} onClick={()=>setOutside(true)}>Outside driver</button>
      </div>
    </div>
    {outside ? <div class="bs-divisor">1 / <input aria-label="Outside microsteps"
      disabled={disabled} {...numberInput({value:divisor,save:enter})} type="text" inputmode="numeric"/>
      {showRates && <Rates {...{editor,motor,turn}}/>}</div> :
      <Picks editor={editor} token={micro} label="Microsteps" options={options.map(o=>[o.value,o.value===1?'1':'1/'+o.value])}/>}
    <h3>Step angle</h3>
    {outside ? <div class="bs-picks">{driver.outsideAngles.map(n=>
      <button key={n} type="button" disabled={disabled} aria-pressed={physical===n}
        onClick={()=>pick(n)}>{n}°</button>)}</div> :
      <Picks editor={editor} token={angle} label="Step angle" options={driver.angles.map(n=>[n,n+'°'])}/>}
  </>;
}
