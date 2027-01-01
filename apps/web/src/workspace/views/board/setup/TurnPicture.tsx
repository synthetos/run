/** @jsxImportSource preact */
import type { Axis } from './types.ts';
import { numberWords } from '../../../settings/units.ts';

export function TurnPicture({axis,travel,belt}: {axis:Axis;travel:number;belt:boolean}) {
  if (!(travel>0)) return null;
  const step = Math.min(272,Math.max(5,travel*5));
  const fraction = axis.turns ? Math.min(359.9,travel)/360 : 0.9997;
  const angle = fraction*Math.PI*2;
  return <svg class="bs-turn" viewBox="0 0 300 68" aria-hidden="true">
    {axis.turns || belt ? <>
      <circle cx="34" cy="34" r="26"/>
      <path d={belt ? 'M34 8H292M34 60H292M110 24v14M250 24v14M110 31H250' : 'M34 34V8'}/>
      <path stroke="var(--blue)" d={`M34 8A26 26 0 ${fraction>0.5?1:0} 1 ${34+26*Math.sin(angle)} ${34-26*Math.cos(angle)}`}/>
      <text x="84" y="40">{numberWords(travel)}{belt ? ' mm' : '° of '+axis.name}</text>
    </> : <>
      <rect x="7" y="12" width="286" height="26" rx="2" fill="currentColor" opacity=".25"/>
      <rect x="14" y="12" width={step} height="26" fill="var(--blue)" opacity=".4"/>
      {Array.from({length:Math.ceil(286/step)},(_,n)=>14+n*step).map(x=><path key={x} d={`M${x} 38L${Math.min(293,x+step/2)} 12`}/>)}
      <path stroke="var(--blue)" d={`M14 44v14M14 51h${step}m0 -7v14`}/>
    </>}
  </svg>;
}
