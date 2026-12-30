import { expect, it } from 'vitest';
import { checkState, decodeStructure, encode } from '../src/index.ts';
import { jobName } from '../src/jobName.ts';
import { pack } from '../src/packing.ts';

it('takes the base name, removes unsafe characters and cuts only whole code points', () => {
  const prefix = 'é'.repeat(30);
  expect(jobName('a/b\\c\u202e.nc')).toEqual({name:'c.nc',length:4,flags:0});
  expect(jobName('a/\x00')).toEqual({name:'',length:0,flags:0});
  expect(jobName(prefix+'🌲')).toEqual({name:prefix+'🌲',length:64,flags:0});
  expect(jobName(prefix+'a🌲b')).toEqual({name:prefix+'a',length:61,flags:1});
});
const row = {id:72,seq:1,machine:2,jobRun:3,flags:1,length:2,name:'é'};
it('checks JobInfo wire layout, direction and strict encoding', () => {
  const wire = Buffer.from('0248010000000200000003000000010200c3a9','hex');
  expect(decodeStructure('pc',wire)).toEqual(row);
  expect(decodeStructure('phone',wire)).toBeNull();
  wire[18] = 255;
  expect(decodeStructure('pc',wire)).toBeNull();
  for (const bad of [{seq:0},{jobRun:0},{flags:2},{name:'a'.repeat(65),length:65}]) {
    expect(encode('pc',{...row,...bad},7)).toBeNull();
  }
});
it('allows one JobInfo per PC mix without any feature bit', () => {
  for (const channel of ['rt','cmd','relay'] as const) {
    const c = {from:'pc',channel,features:0,axes:7};
    expect(pack(c,[row])).not.toBeNull();
    expect(pack(c,[row,row])).toBeNull();
  }
});
it('blanks forbidden characters after unpacking without failing the frame', () => {
  for (const name of '\0\x1f\x7f\x80\x9f\u200e\u200f\u2028\u2029\u202a\u202e\u2066\u2069/\\') {
    const value = {...row,name,length:Buffer.byteLength(name)};
    const decoded = decodeStructure('pc',encode('pc',value,7));
    expect(decoded).toEqual(value);
    expect(checkState(decoded!,null,0)).toBe('blank');
  }
  expect(checkState(row,null,0)).toBe('ok');
});
