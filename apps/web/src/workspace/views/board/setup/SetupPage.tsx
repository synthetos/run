/** @jsxImportSource preact */
import { AllSettings } from '../../../settings/AllSettings.tsx';
import { pictureState } from '../picture/pictures.ts';
import { pinRequest, requestedPart } from '../../../boardNavigation.ts';
import { coolantPinRef } from '../../../boardFacts.ts';
import { useEffect, useRef, useState } from 'preact/hooks';
import { reviewOpen } from '../../../settings/reviewState.ts';
import { ReviewList } from './ReviewList.tsx';
import type { LiveView, WorkspaceModel } from '../../../model.ts';
import { pendingPlan } from '../../../settings/pending.ts';
import { OverviewTab } from '../overview.tsx';
import { CoolantPanel } from './CoolantPanel.tsx';
import { setupFor, type Editor } from './editor.ts';
import { MotorPanel } from './MotorPanel.tsx';
import { SwitchPanel } from './SwitchPanel.tsx';
import { ProbePanel } from './ProbePanel.tsx';
import { SpindlePanel } from './SpindlePanel.tsx';
import { PartsPanel } from './PartsPanel.tsx';
import { PlacePanel } from './PlacePanel.tsx';
import { Stage } from './Stage.tsx';
import { useSettingsVisit } from './SettingsLink.tsx';
import { SetupFoot } from './SetupFoot.tsx';
import { put } from './changes.ts';
import { homingFix } from './wayOut.ts';
import type { Input, Motor, Part } from './types.ts';
import { freePlaces, items } from './parts.ts';

export function SetupPage({view,model=null}: {view:LiveView|null;model?:WorkspaceModel|null}) {
  const editor = setupFor(view);
  if (view && (reviewOpen.value || view.apply.kind !== 'idle')) {
    return <div class="configure-grid bs-grid bs-review">
      {editor && <div class="bs-still" inert>
        <Stage editor={editor} busy={()=>{}} icons={()=>{}} id="" select={()=>{}} choose={()=>{}} place={()=>{}} motor={undefined}/>
      </div>}
      <aside class="bs-panel"><ReviewList {...{editor,view,model}}/></aside>
    </div>;
  }
  if (!editor) return <TableFallback view={view}/>;
  return <Setup key={view?.message?.snapshot.epoch} editor={editor}/>;
}

function TableFallback({view}:{view:LiveView|null}) {
    const snapshot = view?.message?.snapshot;
    if (!snapshot?.identity || !view?.readout.dialectId || snapshot.base==='NOT_CONNECTED') return <OverviewTab view={view}/>;
    const info = pictureState(view.readout.dialectId,snapshot.identity);
    return <div class="bs-table scroll-region settings-tab" tabIndex={0}><p><strong>{info.heading}</strong><br/>{info.detail}</p>
      <AllSettings view={view} pagePerSetting/><SetupFoot view={view}/></div>;
}

function Problems({editor}: {editor:Editor}) {
  const plan = pendingPlan(editor.view);
  if (!plan || plan.ok) return null;
  return <div class="bs-issue">{plan.refused.map((issue,index)=>{
    const fix = homingFix(editor.board,editor.read,editor.draft,issue);
    return <div key={issue.key+issue.code}>
      {plan.refused.length>1 && <strong class="bs-issue-count">{index+1} of {plan.refused.length}</strong>}
      {issue.message}
      {fix && <button type="button" class="primary" disabled={!!editor.blocked} onClick={()=>editor.change(fix.patch)}>{fix.label}</button>}</div>;
  })}</div>;
}

function Portrait({part,icons}: {part:Part|undefined;icons:Partial<Record<Part['kind'],string>>}) {
  if (!part || part.kind==='motor') return null;
  const src = icons[part.kind];
  return <div class="bs-portrait" data-kind={part.kind} aria-hidden="true">
    {src ? <img src={src} alt="" draggable={false}/> : <span class={'bs-'+part.kind}/>}
  </div>;
}

function motorOf(part?:Part) {
  return part?.kind==='motor' ? part.item : undefined;
}

function Setup({editor}: {editor:Editor}) {
  const [id,select] = useState('');
  const [dragging,busy] = useState(false);
  const [icons,setIcons] = useState<Partial<Record<Part['kind'],string>>>({});
  const {board,read,values} = editor;
  const target = requestedPart.value;
  useEffect(()=>{
    if (target) {
      select(target);
      requestedPart.value=null;
    }
  },[target]);
  const asked = pinRequest.value;
  useEffect(()=>{
    if (asked && asked===coolantPinRef() && board.coolant) {
      select(board.coolant.id);
      pinRequest.value=null;
    }
  },[asked,board.coolant]);
  const selected = items(board,values,{fresh:id,coolant:true}).find(p=>p.item.id===id);
  const motor = motorOf(selected);
  function choose(item:Motor) {
    if (values[item.keys.power]===board.power.off && !editor.change(put(board,read,values,{kind:'motor',item}))) return;
    select(item.id);
  }
  function chooseKind(kind:Part['kind']) {
    if (kind==='motor') {
      const free = freePlaces(board,values,kind);
      if (free.length>1) return select(id===kind ? '' : kind);
      const next = board.motors.find(m=>free.some(p=>p.id===m.id));
      if (next) choose(next);
    } else if (kind==='probe') {
      select(board.inputs.find(i=>values[i.key]===board.modes.probe)?.id ?? 'probe');
    } else select(kind);
  }
  const grid = useRef<HTMLDivElement>(null);
  const close = ()=>{
    select('');
    requestAnimationFrame(()=>grid.current?.querySelector<HTMLButtonElement>('[data-part]:enabled')?.focus());
  };
  const moveProbe = (item:Input)=>{
    if (editor.change(put(board,read,values,{kind:'probe',item}))) select(item.id);
  };
  function place(kind:Part['kind'],target:string) {
    if (editor.blocked || !freePlaces(board,values,kind).some(p=>p.id===target)) return;
    if (kind==='motor') return choose(board.motors.find(m=>m.id===target)!);
    if (kind==='probe') return moveProbe(board.inputs.find(i=>i.id===target)!);
    select(target);
  }
  const parts = !id || id==='motor';
  const visit = useSettingsVisit(editor, selected);
  return <><div hidden={visit.open} ref={grid} class="configure-grid bs-grid">
    <Stage busy={busy} icons={setIcons} {...{editor,motor,choose,id,select,place}}/>
    <aside class="bs-panel">
      <div class="bs-body" key={id}>
        {!parts && <h2>{heading(id,selected)}<button type="button" aria-label="Close" onClick={close}>×</button></h2>}
        <Portrait part={selected} icons={icons}/>
        {motor && <MotorPanel {...{editor,motor,close}}/>}
        {selected?.kind==='switch' && <SwitchPanel editor={editor} input={selected.item} close={close}
          fresh={values[selected.item.key]===board.modes.off}/>}
        {selected?.kind==='probe' && <ProbePanel editor={editor} input={selected.item} close={close} choose={moveProbe}/>}
        {selected?.kind==='spindle' && <SpindlePanel editor={editor}/>}
        {selected?.kind==='coolant' && <section data-pin-card={coolantPinRef()}><CoolantPanel/></section>}
        {(id==='switch'||id==='probe') && <PlacePanel editor={editor} kind={id} choose={i=>id==='probe'?moveProbe(i):select(i.id)}/>}
        {parts && <PartsPanel picking={id==='motor'} icons={icons} editor={editor} choose={chooseKind}/>}
      </div>
      <div class="bs-actions">
        <Problems editor={editor}/>
        <SetupFoot view={editor.view} link={visit.link} dragging={dragging} inlineIssues/>
      </div>
    </aside>
  </div>{visit.table}</>;
}

function heading(id:string,part?:Part) {
  if (id==='switch') return 'Where is the switch?';
  if (id==='probe') return 'Where is the probe?';
  if (part?.kind==='switch') return part.item.name+' switch';
  if (part?.kind==='probe') return 'Probe';
  return part?.item.name;
}
