import { settingsDefsFor } from '@synthetos/schema';
import { expect, it } from 'vitest';
import { v8Setup } from '../src/workspace/views/board/setup/boards/tinygV8h.ts';
import { freePlaces, items, partners } from '../src/workspace/views/board/setup/parts.ts';

const board = v8Setup(settingsDefsFor('tinyg-en')!)!;
const values = { '1pm':1, '2pm':2, '3pm':0, '1ma':0, '2ma':0, xsn:1, zsx:4, asn:0, ysn:0 };

it('unread settings are neither active nor free, and A never offers a probe', () => {
  expect(items(board,values).map(p => p.kind)).toEqual(['motor','motor','switch','probe','spindle']);
  expect(freePlaces(board,values,'motor').map(p => p.id)).toEqual(['motor3']);
  expect(freePlaces(board,values,'switch').map(p => p.id)).toEqual(['amin','ymin']);
  expect(freePlaces(board,values,'probe').map(p => p.id)).toEqual(['ymin']);
});
it('keeps a switch awaiting a function visible without assigning a mode', () => {
  const pending = { fresh: 'ymin', coolant: true };
  expect(items(board,values,pending).map(p => p.item.id)).toEqual(['motor2','motor1','ymin','xmin','zmax','spindle','coolant']);
  expect(freePlaces(board,values,'switch',pending).map(p => p.id)).toEqual(['amin']);
  expect(freePlaces(board,values,'probe',pending)).toEqual([]);
});
it('only active motors on the same known axis are partners', () => {
  const first = board.motors.find(m => m.id === 'motor1')!;
  expect(partners(board,values,first).map(m => m.id)).toEqual(['motor2']);
  expect(partners(board,{'1pm':1,'2pm':2},first)).toEqual([]);
  expect(partners(board,{...values,'1pm':0},first)).toEqual([]);
});
