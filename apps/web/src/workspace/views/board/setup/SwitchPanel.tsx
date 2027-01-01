/** @jsxImportSource preact */
import type { Editor } from './editor.ts';
import type { Input } from './types.ts';
import { takeAway } from './changes.ts';
import { Picks } from './NumberEntry.tsx';

export interface InputProps {editor:Editor;input:Input;close:()=>void}

export function Contact({editor,token,label}: {editor:Editor;token:string;label:string}) {
  const options = editor.defs.tokens.get(token)?.values?.map(v=>[v.value,editor.board.shortValues.contact?.[v.value]??v.label] as const);
  return options ? <><h3>{label}</h3><Picks {...{editor,token,label,options}}/></> : null;
}

export function RemoveInput({editor,input,close}: InputProps) {
  return <div class="bs-away"><button type="button" disabled={!editor.editable(input.key)}
    onClick={()=>{if(editor.change(takeAway(editor.board,{kind:'switch',item:input}))) close();}}>Take away</button>
    Sets {input.name} to off.</div>;
}

export function SwitchPanel({fresh,...props}: InputProps & {fresh:boolean}) {
  const {editor,input} = props;
  const {homing,limit,both} = editor.board.modes;
  const mode = editor.values[input.key];
  return <>
    <h3>What does it do?</h3>
    <Picks editor={editor} token={input.key} label={input.name} options={[[homing,'Homing'],[limit,'Limit'],[both,'Both']]}/>
    <p>{(mode===homing||mode===both) && input.axis+' finds its zero here. '}
      {(mode===limit||mode===both) && 'Stops the machine when pressed.'}</p>
    {input.contact && <Contact editor={editor} token={input.contact} label="All switches are"/>}
    {!fresh && <RemoveInput {...props}/>}
  </>;
}
