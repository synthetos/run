import { CoolantPanel } from '../src/workspace/views/board/setup/CoolantPanel.tsx';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { boardView } from './boardViews.ts';
import { setupFor } from '../src/workspace/views/board/setup/editor.ts';
import { PlacePanel } from '../src/workspace/views/board/setup/PlacePanel.tsx';
import { SpindlePanel } from '../src/workspace/views/board/setup/SpindlePanel.tsx';
import { SwitchPanel } from '../src/workspace/views/board/setup/SwitchPanel.tsx';

const settings = {xsn:1,xsx:0,ysn:0,ysx:0,zsn:0,zsx:1,asn:0,asx:0,st:0,prbp:0,p1csl:300,p1wsl:300,p1csh:500,p1wsh:500};
const editor = setupFor(boardView({settings}))!;

it('offers no rotary probe place and keeps occupied inputs disabled',()=>{
  const html = renderToString(h(PlacePanel,{editor,kind:'probe',choose:()=>{}}));
  expect(html).not.toContain('A min');
  expect(html).toContain('X min');
  expect(html.match(/disabled/g)).toHaveLength(2);
});

it('a new switch has no selected function or Take away action',()=>{
  const input = editor.board.inputs.find(i=>i.id==='xmin')!;
  const html = renderToString(h(SwitchPanel,{editor,input:{...input,key:'xsx'},fresh:true,close:()=>{}}));
  expect(html).not.toContain('Take away');
  expect(html).toContain('All switches are');
  expect(html).not.toContain('finds its zero here');
});

it('shows independent reverse speeds only when the read values differ',()=>{
  function count(reverse:number) {
    const e = setupFor(boardView({settings:{...settings,p1wsh:reverse}}))!;
    return renderToString(h(SpindlePanel,{editor:e})).match(/<input/g)?.length;
  }
  expect(count(500)).toBe(2);
  expect(count(600)).toBe(3);
});
it('keeps wiring choices unavailable without a machine and offers the machine page',()=>{
  const html = renderToString(h(CoolantPanel,{}));
  expect(html).toContain('Coolant is kept with your machine.');
  expect(html).toContain('Choose a machine');
  expect(html).toMatch(/<fieldset[^>]*disabled/);
  expect(html).toContain('Flood');
  expect(html).toContain('Mist');
});
