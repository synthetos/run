import { changeRisk, settingsDefsFor } from '@synthetos/schema';
import { expect, it } from 'vitest';
import { v8Setup } from '../src/workspace/views/board/setup/boards/tinygV8h.ts';
import { describeChange } from '../src/workspace/views/board/setup/words.ts';

const defs = settingsDefsFor('tinyg-en')!;
const board = v8Setup(defs)!;
const show = (key: string, from: number, to: number) =>
  describeChange({board,defs,inches:false}, { '1ma':0, [key]:from }, { [key]:to }, key)!;

it('names every part setting and preserves its existing risk and consequence', () => {
  const keys = [...board.motors,...board.axes,board.spindle!].flatMap(p => Object.values(p.keys));
  keys.push(...board.inputs.map(i => i.key),board.inputs[0]!.contact!,board.probeContact!);
  for (const key of keys) {
    const line = show(key,0,1);
    expect(line?.what, key).toBeTruthy();
    expect(line?.part, key).toBeTruthy();
    expect(line?.risk, key).toEqual(changeRisk(defs.dialect,key,0,1));
  }
  expect(show('other',0,1)).toBeNull();
});

it.each([
  ['1po',0,1,'Motor 1','Direction','Normal','Reversed'],
  ['1pm',0,2,'Motor 1','Power','Never','During a job'],
  ['1tr',1.25,8,'Motor 1','One turn','1.25 mm','8 mm'],
  ['1mi',2,4,'Motor 1','Microsteps','1/2','1/4'],
  ['xsn',0,1,'X min','Input','Off','Homing'],
  ['st',0,1,'All switches','Contact','Normally open','Normally closed'],
  ['prbp',0,1,'Probe','Contact','Normally open','Normally closed'],
  ['p1wsh',1000,2000,'Spindle','Highest speed, reverse','1 000 rpm','2 000 rpm'],
] as const)('%s uses the short setup labels', (...row) => {
  const [key,was,now,part,what,from,to] = row;
  expect(show(key,was,now)).toMatchObject({part,what,from,to});
});

it('uses the axis on each side of a remapping and the read units', () => {
  const read = {'1ma':0,'1tr':0.1};
  expect(describeChange({board,defs,inches:true},read,{'1ma':3,'1tr':360},'1tr')).toMatchObject({from:'0.1 in',to:'360°'});
  expect(describeChange({board,defs,inches:true},read,{},'1tr')).toBeNull();
});
