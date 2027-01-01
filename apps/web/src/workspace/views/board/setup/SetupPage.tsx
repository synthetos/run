/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import type { LiveView } from '../../../model.ts';
import { AllSettings } from '../../../settings/AllSettings.tsx';
import { pictureState } from '../picture/pictures.ts';
import { OverviewTab } from '../overview.tsx';
import { setupFor, type Editor } from './editor.ts';
import { MotorPanel } from './MotorPanel.tsx';
import { Stage } from './Stage.tsx';
import { SetupFoot } from './SetupFoot.tsx';
import { put } from './changes.ts';
import type { Motor } from './types.ts';
import { freePlaces, items } from './parts.ts';
import '../../../../styles/board-setup.css';

export function SetupPage({view}: {view:LiveView|null}) {
  const editor = setupFor(view);
  if (!editor) {
    const snapshot = view?.message?.snapshot;
    if (!snapshot?.identity || !view?.readout.dialectId || snapshot.base==='NOT_CONNECTED') return <OverviewTab view={view}/>;
    const info = pictureState(view.readout.dialectId,snapshot.identity);
    return <div class="bs-table"><p><strong>{info.heading}</strong><br/>{info.detail}</p>
      <AllSettings view={view}/><SetupFoot view={view}/></div>;
  }
  return <Setup key={view?.message?.snapshot.epoch} editor={editor}/>;
}

function Setup({editor}: {editor:Editor}) {
  const [id,select] = useState('');
  const {board,read,values} = editor;
  const selected = items(board,values).find(p=>p.kind==='motor' && p.item.id===id);
  const motor = selected?.kind==='motor' ? selected.item : undefined;
  function choose(item:Motor) {
    if (values[item.keys.power]===board.power.off && !editor.change(put(board,read,values,{kind:'motor',item}))) return;
    select(item.id);
  }
  const close = ()=>select('');
  return <div class="configure-grid bs-grid">
    <Stage {...{editor,motor,choose}}/>
    <aside class="bs-panel">
      <div class="bs-body" key={id}>
        {motor ? <><h2>{motor.name}<button type="button" aria-label="Close" onClick={close}>×</button></h2>
          <MotorPanel {...{editor,motor,close}}/></> : <PartsPanel {...{editor,choose}}/>}
      </div>
      <SetupFoot view={editor.view}/>
    </aside>
  </div>;
}

function PartsPanel({editor,choose}: {editor:Editor;choose:(m:Motor)=>void}) {
  const {board,values} = editor;
  const free = freePlaces(board,values,'motor');
  const n = items(board,values).filter(p=>p.kind==='motor').length;
  const next = board.motors.find(m=>free.some(p=>p.id===m.id));
  return <>
    <h2>{n?'Your machine':'Add a part'}</h2>
    {n>0 && <p>Press a part on the board to change it.</p>}
    <div class="bs-parts"><button type="button" disabled={!next||!editor.editable(next.keys.power)} onClick={()=>next&&choose(next)}>
      <span class="bs-motor"/>Stepper motor<small>{n===board.motors.length?'All':n+' of'} {board.motors.length} in use</small>
    </button></div>
  </>;
}
