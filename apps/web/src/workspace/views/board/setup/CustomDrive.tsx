/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import { INCHES_BLOCKED } from '../../../settings/pending.ts';
import { numberInput } from '../../numberField.ts';
import { drives,travelPerTurn } from './drives.ts';
import { screwTravel } from './scaling.ts';
import type { Editor } from './editor.ts';
import { TurnPicture } from './TurnPicture.tsx';
import type { Axis } from './types.ts';

export function CustomDrive({editor,token,axis}:{editor:Editor;token:string;axis:Axis}) {
  const {inches}=editor;
  const travel=editor.values[token];
  const [pitch,setPitch]=useState<number>(drives.pitch);
  const [custom,setCustom]=useState(false);
  const [teeth,setTeeth]=useState<number>();
  const disabled=!editor.editable(token);
  const perTurn=(n:number)=>screwTravel(n,inches);
  const selected=teeth && teeth*pitch===travel ? teeth : drives.teeth.find(t=>t*pitch===travel);
  const belt=!inches && selected!==undefined;
  const change=(count:number,spacing:number)=>{
    const value=travelPerTurn({kind:'belt',teeth:count,pitch:spacing});
    if(value===null || !editor.change({[token]:value}))return false;
    setTeeth(count);
    setPitch(spacing);
    return true;
  };
  const spacing=(n:number)=>{
    if(n<=0)return false;
    if(belt)return change(selected,n);
    setPitch(n);
    return true;
  };
  return <>
    {typeof travel==='number' && <TurnPicture axis={axis} travel={inches?travel*25.4:travel} belt={belt}/>}
    <div class="bs-drive bs-custom"><span>Screw,<br/>{inches?'per inch':'mm'}</span>
      {drives.screws.map(n=><button type="button" key={n} disabled={disabled}
        aria-pressed={!belt && travel===perTurn(n)} onClick={()=>{setCustom(false);setTeeth(undefined);editor.change({[token]:perTurn(n)});}}>{n}</button>)}
      <button type="button" disabled={disabled} aria-pressed={!belt && !drives.screws.some(n=>travel===perTurn(n))}
        onClick={e=>{
          const input=e.currentTarget.closest('.bs-body')?.querySelector<HTMLInputElement>('.bs-entry input');
          input?.focus();
          input?.select();
        }}>Custom</button>
    </div>
    {inches && <small>{INCHES_BLOCKED}</small>}
    {!inches && <div class="bs-drive bs-custom"><span>Belt</span>
      {drives.teeth.map(n=><button type="button" key={n} disabled={disabled} aria-pressed={selected===n}
        onClick={()=>{if(change(n,pitch))setCustom(false);}}>{n}</button>)}
      {custom ? <input  aria-label="Belt teeth" disabled={disabled}
        {...numberInput({value:selected,save:n=>change(n,pitch)})} type="text" inputmode="numeric"/> :
        <button type="button" disabled={disabled} onClick={e=>{
          const row=e.currentTarget.parentElement;
          setCustom(true);
          requestAnimationFrame(()=>row?.querySelector<HTMLInputElement>('input')?.select());
        }}>Custom</button>}
      teeth of <input disabled={disabled} aria-label="Belt pitch"
        {...numberInput({value:pitch,save:spacing})} type="text" inputmode="decimal"/> mm</div>}
  </>;
}
