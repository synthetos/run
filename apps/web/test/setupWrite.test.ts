import { expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { w20 } from '@synthetos/safety';
import type { ApplyState, ApplyStep } from '../src/live/settingsApply.ts';
import { WriteMoment } from '../src/workspace/views/board/setup/WriteMoment.tsx';

const step: ApplyStep = { key:'xsn', label:'X min', from:0, to:1, words:'Homing', status:'verified', afterWrite:'W20' };
const saved = { mode:'apply', backupName:'settings.json' } as const;
const render = (state:ApplyState) => renderToString(h(WriteMoment, {state,model:null,blocked:null}));

it('counts verified settings only and offers no actions while writing or backing up', () => {
  expect(render({kind:'idle'})).toBe('');
  expect(render({kind:'backingUp',done:2,of:9})).toContain('2 of 9');
  const html = render({...saved,kind:'writing',steps:[step,{...step,key:'xsv',status:'writing'}]});
  expect(html).toContain('aria-valuenow="1"');
  expect(html).toContain('aria-valuemax="2"');
  expect(html).not.toContain('<button');
});

it('keeps W20 on a verified change, including when a later setting failed', () => {
  const html = render({...saved,kind:'done',steps:[step]});
  expect(html).toContain('1 change written');
  expect(html).toContain(w20());
  expect(html).toContain('Done');
  const failed = render({...saved,kind:'failed',revertable:false,message:'Link lost',steps:[step,{...step,key:'xsv',label:'X speed',status:'failed'}]});
  expect(failed).toContain('Link lost');
  expect(failed).toContain('X speed');
  expect(failed).toContain(w20());
  expect(failed).not.toContain('Revert to the backup');
});

it('never reports a write for a failed backup', () => {
  const html = render({kind:'failed',steps:[],message:'Nothing was written: backup failed.',backupName:null,mode:'apply',revertable:false});
  expect(html).toContain('Nothing was written');
  expect(html).toContain('Try again');
  expect(html).not.toContain('Done');
});
