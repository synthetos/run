/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import { spindleSpeed } from './changes.ts';
import type { Editor } from './editor.ts';
import { NumberEntry, Picks } from './NumberEntry.tsx';

function Speed({editor,side}: {editor:Editor; side:Parameters<typeof spindleSpeed>[2]}) {
  const spindle = editor.board.spindle!;
  const token = spindle.keys[side];
  if (!token) return null;
  const label = editor.board.shortNames[side]!;
  return <><h3>{label}</h3><NumberEntry {...{editor,token,label}} unit="rpm"
    save={n=>editor.change(spindleSpeed(spindle,editor.read,side,n))}/></>;
}

export function SpindlePanel({editor}: {editor:Editor}) {
  const [wiring,set] = useState(false);
  const {board,defs,read} = editor;
  if (!board.spindle) return null;
  const keys = board.spindle.keys;
  return <>
    <div class="bs-tabs">{['Speed','Wiring'].map((label,i)=><button type="button" key={label}
      aria-pressed={wiring===(i===1)} onClick={()=>set(i===1)}>{label}</button>)}</div>
    {wiring ? (['on','direction'] as const).map(k=>{
      const token = keys[k];
      if (!token) return null;
      const role = k==='direction'?'spindleDirection':k;
      const options = defs.tokens.get(token)?.values?.map(v=>[v.value,board.shortValues[role]?.[v.value]??v.label] as const);
      const label = board.shortNames[role]!;
      return options && <div key={k}><h3>{label}</h3><Picks {...{editor,token,options,label}}/></div>;
    }) : <>
      <Speed editor={editor} side="cwHigh"/>
      {keys.ccwHigh && (!keys.cwHigh || read[keys.ccwHigh]!==read[keys.cwHigh]) && <Speed editor={editor} side="ccwHigh"/>}
      <Speed editor={editor} side="cwLow"/>
      {keys.ccwLow && (!keys.cwLow || read[keys.ccwLow]!==read[keys.cwLow]) && <Speed editor={editor} side="ccwLow"/>}
    </>}
  </>;
}
