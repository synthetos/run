/** @jsxImportSource preact */
import { numberInput } from '../../numberField.ts';
import { keypad } from '../../fields/readNumber.ts';
import { numberWords } from '../../../settings/units.ts';
import type { Editor } from './editor.ts';

interface Props {
  editor: Editor;
  token: string;
  label: string;
  unit: string;
  previousUnit?: string;
  save?: (n:number) => boolean;
}

export function NumberEntry({editor,token,label,unit,previousUnit=unit,save}: Props) {
  const range = editor.defs.tokens.get(token)?.write?.range;
  const was = editor.read[token];
  const current = editor.values[token];
  const value = typeof current === 'number' ? current : undefined;
  const changed = value !== was && typeof was === 'number';
  return <div class="bs-entry">
    <input key={token} disabled={!editor.editable(token)} aria-label={label}
      {...numberInput({value,save:n=>save ? save(n) : editor.change({[token]:n})})} type="text" inputmode={keypad(range?.min)}/>
    {unit}
    {changed && <small>now {numberWords(was)} {previousUnit}</small>}
  </div>;
}

export function Picks({editor,token,label,options}: {editor:Editor; token:string; label:string; options:readonly (readonly [number,string])[]}) {
  return <div role="group" aria-label={label} class="bs-picks">
    {options.map(([n,name])=><button type="button" key={n} disabled={!editor.editable(token)}
      aria-pressed={editor.values[token]===n} onClick={()=>editor.change({[token]:n})}>{name}</button>)}
  </div>;
}
