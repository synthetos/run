import { setAxis, takeAway } from '../src/workspace/views/board/setup/changes.ts';
import { MotorPanel } from "../src/workspace/views/board/setup/MotorPanel.tsx";
import { AxisPanel } from "../src/workspace/views/board/setup/AxisPanel.tsx";
import { beforeEach, expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { boardView } from './boardViews.ts';
import { clearDraft, draftStore, setDraft } from '../src/workspace/boardFacts.ts';
import { SetupPage } from '../src/workspace/views/board/setup/SetupPage.tsx';
import { setupFor } from '../src/workspace/views/board/setup/editor.ts';

const settings = { '1pm':2,'1ma':0,'1tr':1.25,'2pm':0,xam:1, yam:0, xvm:1000, xtn:0, xtm:100 };
beforeEach(()=>clearDraft());

it('shows the configured motor only on known hardware', () => {
  const view = boardView({settings});
  expect(renderToString(h(SetupPage,{view}))).toContain('Motor 1');
  expect(renderToString(h(SetupPage,{view:null}))).not.toContain('Motor 1');
  expect(setupFor(boardView({settings,dialectId:'other'}))).toBeNull();
});
it('stages a travel edit and removes it on return to the reading', () => {
  const editor = setupFor(boardView({settings}))!;
  editor.change({'1tr':8});
  expect(draftStore.value.value).toEqual({'1tr':8});
  editor.change({'1tr':1.25});
  expect(draftStore.value.value).toEqual({});
});
it('rejects a whole patch when a target was unread or out of scope', () => {
  const editor = setupFor(boardView({settings}))!;
  editor.change({'1tr':8,'3ma':1});
  editor.change({'1tr':8,fb:1});
  expect(draftStore.value.value).toEqual({});
});
it('keeps lengths locked in inches, and all edits locked on a read-only board', () => {
  for (const view of [boardView({settings,unit:0}),boardView({settings,readOnly:true}),boardView({settings,settingsWrites:false})]) {
    setupFor(view)?.change({'1tr':8});
    expect(draftStore.value.value).toEqual({});
  }
});

it('a pending axis and its mode are staged together, a blocked patch clears nothing',()=>{
  const active = setupFor(boardView({settings}))!;
  expect(active.change({'1ma':1,yam:1})).toBe(true);
  const blocked = setupFor(boardView({settings,settingsWrites:false}))!;
  expect(blocked.change({'1ma':null,yam:null})).toBe(false);
  expect(draftStore.value.value).toEqual({'1ma':1,yam:1});
});

it('keeps the existing review as the only destination of the write button',()=>{
  const view = boardView({settings});
  setupFor(view)!.change({'1tr':8});
  const html = renderToString(h(SetupPage,{view}));
  expect(html).toContain('Write 1 change');
  expect(html).not.toContain('apply-settings');
});

it('keeps the footer without actions when no draft exists',()=>{
  const html = renderToString(h(SetupPage,{view:boardView({settings})}));
  expect(html).toContain('bs-foot');
  expect(html).not.toMatch(/Write 0|Discard/);
});
it('offers navigation only for a ready file blocking an otherwise writable board',()=>{
  const view = boardView({settings});
  setupFor(view)!.change({'1tr':8});
  const snapshot = view.message!.snapshot;
  Object.assign(snapshot,{job:{phase:'ready'}});
  const show = ()=>renderToString(h(SetupPage,{view}));
  expect(show()).toContain('A job is loaded. Open Job and press Close.');
  expect(show()).toContain('>Open Job<');
  Object.assign(snapshot.live,{vel:2});
  expect(show()).not.toContain('>Open Job<');
  Object.assign(snapshot,{job:{phase:'running'}});
  expect(show()).not.toContain('>Open Job<');
});
it('uses the settings table and a compact note on unpictured hardware',()=>{
  const view = boardView({settings});
  Object.assign(view.message!.snapshot.identity!,{hv:7});
  const html = renderToString(h(SetupPage,{view}));
  expect(html).toContain('all-settings-title');
  expect(html).not.toContain('bs-drawing');
});

it('draws linear, belt and rotary travel and keeps the board reading beside a draft',()=>{
  for (const [axis,travel,label] of [[0,8,'Screw'],[0,40,'Belt'],[3,90,'Gear']] as const) {
    clearDraft();
    const view = boardView({settings:{...settings,'1ma':axis}});
    setupFor(view)!.change({'1tr':travel});
    const editor = setupFor(view)!;
    const html = renderToString(h(MotorPanel,{editor,motor:editor.board.motors.find(m=>m.id==='motor1')!,close:()=>{}}));
    expect(html).toContain(label);
    expect(html).not.toContain(axis === 3 ? "Screw" : "Gear");
    if (axis === 3) expect(html).not.toContain("Belt");
    expect(html).toContain('now 1.25');
    expect(html).toContain('bs-turn');
  }
});

it('draws the travel span from the endpoints and marks the home switch',()=>{
  const editor = setupFor(boardView({settings:{...settings,xsn:1,xtn:-40,xtm:50}}))!;
  const html = renderToString(h(AxisPanel,{editor,axis:editor.board.axes[0]!}));
  expect(html).toContain('90 mm long');
  expect(html).toContain('homes here');
});

function assignMotor(second = 2) {
  const view = boardView({settings:{...settings,xam:0,'1ma':2,'2ma':second,'2pm':2}});
  const edit = () => setupFor(view)!;
  function assign(index:number, name:string|null) {
    const {board,values,change} = edit();
    const motor = board.motors.find(m=>m.id==="motor"+(index+1))!;
    const patch = name ? setAxis(board,values,motor,board.axes.find(a=>a.name===name)!)
      : takeAway(board,{kind:'motor',item:motor});
    expect(change(patch)).toBe(true);
  }
  return {edit,assign};
}

it('undoes only the last motor’s automatic axis change',()=>{
  const {edit,assign} = assignMotor();
  assign(0,'X');
  assign(1,'X');
  assign(0,'Y');
  expect(edit().draft.xam).toBe(1);
  assign(1,null);
  expect(edit().draft.xam).toBeUndefined();
  expect(edit().draft.yam).toBe(1);
  assign(0,'X');
  expect(edit().draft.yam).toBeUndefined();
});

it('keeps an axis explicitly enabled by the person',()=>{
  const {edit,assign} = assignMotor();
  assign(0,'X');
  expect(edit().change({xam:1})).toBe(true);
  assign(0,'Y');
  expect(edit().draft.xam).toBe(1);
});

it('restores an explicit Off even if another motor already mapped there before the edit',()=>{
  const view = boardView({settings:{...settings,'2ma':2,'2pm':2}});
  const edit = () => setupFor(view)!;
  const {board} = edit();
  const motor = board.motors.find(m=>m.id==='motor2')!;
  expect(edit().change({xam:0})).toBe(true);
  for (const axis of board.axes.slice(0,2)) {
    expect(edit().change(setAxis(board,edit().values,motor,axis))).toBe(true);
  }
  expect(edit().draft.xam).toBe(0);
});

it('offers the homing fix instead of a primary Write that would only repeat the refusal',()=>{
  const view = boardView({settings:{...settings,xsn:1,xsx:0,ysn:0,ysx:0,zsn:0,zsx:1,asn:0,asx:0,st:0}});
  setupFor(view)!.change({xsx:1});
  const show = ()=>renderToString(h(SetupPage,{view}));
  expect(show()).toMatch(/class="bs-write" disabled/);
  expect(show()).toContain('class="primary">Stop homing at X min');
  setupFor(view)!.change({xsn:0});
  expect(show()).not.toContain('class="bs-write" disabled');
});

it('never presents a linear reading as degrees after switching to A',()=>{
  const view = boardView({settings:{...settings,aam:1}});
  setupFor(view)!.change({'1ma':3,'1tr':90});
  const editor=setupFor(view)!;
  const html=renderToString(h(MotorPanel,{editor,motor:editor.board.motors.find(m=>m.id==='motor1')!,close:()=>{}}));
  expect(html).toContain('now 1.25 mm');
  expect(html).not.toContain('now 1.25 °');
});

it('keeps the cause across an unrelated Board edit but respects an explicit mode edit',()=>{
  const {edit,assign}=assignMotor();
  assign(0,'X');
  setDraft('1tr',8);
  assign(0,'Y');
  expect(edit().draft.xam).toBeUndefined();
  expect(edit().draft['1tr']).toBe(8);
  setDraft('yam',1);
  assign(0,'X');
  expect(edit().draft.yam).toBe(1);
});

it.each(['draft','board'])('keeps an automatic activation needed by another motor in the %s',source=>{
  const {edit,assign} = assignMotor(source==='board'?0:2);
  assign(0,'X');
  if(source==='draft') setDraft('2ma',0);
  assign(0,'Y');
  expect(edit().draft.xam).toBe(1);
});
