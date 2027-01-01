/** @jsxImportSource preact */
import { Contact, RemoveInput, type InputProps } from './SwitchPanel.tsx';
import type { Input } from './types.ts';

export function ProbePanel({choose,...props}: InputProps & {choose:(input:Input)=>void}) {
  const {editor,input} = props;
  const {board,values} = editor;
  return <>
    <h3>Input</h3>
    <div class="bs-probes">{board.inputs.filter(i=>i.probe).reverse().map(i=>
      <button type="button" key={i.id} aria-pressed={i===input} disabled={!editor.editable(i.key) ||
        (i!==input && values[i.key]!==board.modes.off)} onClick={()=>choose(i)}>{i.name}</button>)}</div>
    {board.probeContact && <Contact editor={editor} token={board.probeContact} label="The probe is"/>}
    <RemoveInput {...props}/>
  </>;
}
