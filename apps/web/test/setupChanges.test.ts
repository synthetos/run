import { settingsDefsFor } from '@synthetos/schema';
import { expect, it } from 'vitest';
import { v8Setup } from '../src/workspace/views/board/setup/boards/tinygV8h.ts';
import { applyPatch, put, setAxis, takeAway, spindleSpeed } from '../src/workspace/views/board/setup/changes.ts';
import { homingFix } from '../src/workspace/views/board/setup/wayOut.ts';
import { travelPerTurn } from '../src/workspace/views/board/setup/drives.ts';

const board = v8Setup(settingsDefsFor('tinyg-en')!)!;
const motor = { kind: 'motor', item: board.motors[0]! } as const;
const pin = (id: string) => board.inputs.find(i => i.id === id)!;
const values = { '4pm': 0, '4ma': 3, xam: 0, asn: 0, xsn: 0, xsx: 0, ysn: 0, ysx: 0, zsn: 0, zsx: 4 };

it('adds only power, restores previously selected power and never guesses unread power', () => {
  expect(put(board,values,values,motor)).toEqual({'4pm':2});
  expect(put(board,{'4pm':3},values,motor)).toEqual({'4pm':3});
  expect(put(board,{},values,motor)).toBeNull();
});
it('removing a motor drops all its pending values and sets power off', () => {
  expect(takeAway(board,motor)).toEqual({'4pm':0,'4ma':null,'4po':null,'4mi':null,'4sa':null,'4tr':null});
});
it('selecting an axis enables only a known disabled mode', () => {
  const axis = board.axes[0]!;
  expect(setAxis(board,values,motor.item,axis)).toEqual({'4ma':0,xam:1});
  expect(setAxis(board,{xam:1},motor.item,axis)).toEqual({'4ma':0});
  expect(setAxis(board,{},motor.item,axis)).toBeNull();
});
it('leaves a new switch undecided, removes the old probe and rejects an ineligible or occupied input', () => {
  const probe = {kind:'probe',item:pin('xmin')} as const;
  expect(put(board,values,values,{...probe,kind:'switch'})).toEqual({});
  expect(put(board,values,values,probe)).toEqual({zsx:0,xsn:4});
  expect(put(board,values,values,{...probe,item:pin('amin')})).toBeNull();
  expect(put(board,values,{...values,xsn:1},probe)).toBeNull();
  expect(takeAway(board,probe)).toEqual({xsn:0});
});
it('preserves the other direction for asymmetric spindle speeds', () => {
  const spindle = board.spindle!;
  expect(spindleSpeed(spindle,{p1csl:20,p1wsl:20},'cwLow',30)).toEqual({p1csl:30,p1wsl:30});
  expect(spindleSpeed(spindle,{p1csl:20,p1wsl:10},'ccwLow',30)).toEqual({p1wsl:30});
  expect(spindleSpeed(spindle,{},'cwHigh',30)).toBeNull();
});
it('offers the old end only on a matching refusal and preserves its limit', () => {
  const issue = {key:'xsn',code:'multipleHomingSwitches'};
  const read = {xsn:3,xsx:0};
  expect(homingFix(board,read,{xsx:1},issue)).toEqual({label:'Stop homing at X min',patch:{xsn:2}});
  expect(homingFix(board,{xsn:0,xsx:1},{xsn:1},issue)?.patch).toEqual({xsx:0});
  expect(homingFix(board,read,{xsx:1},{...issue,code:'other'})).toBeNull();
  expect(homingFix(board,read,{},issue)).toBeNull();
});
it('converts screws and timing belts to mm, and reduction ratios to degrees', () => {
  expect(travelPerTurn({kind:'screw',lead:1.25})).toBe(1.25);
  expect(travelPerTurn({kind:'belt',pitch:2.5,teeth:16})).toBe(40);
  expect(travelPerTurn({kind:'gear',ratio:6})).toBe(60);
  expect(travelPerTurn({kind:'gear',ratio:0})).toBeNull();
  expect(travelPerTurn({kind:'belt',pitch:-2,teeth:16})).toBeNull();
});

it('passes only hand edits to the draft setter and clears a return to the read value', () => {
  const changes: unknown[] = [];
  const save = (...args: unknown[]) => changes.push(args);
  applyPatch(values,{'4ma':3,'4pm':2,'4tr':null},save);
  expect(changes).toEqual([['4ma',null,'hand'],['4pm',2,'hand'],['4tr',null,'hand']]);
});
