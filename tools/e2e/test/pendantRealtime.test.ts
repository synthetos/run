import {expect,it} from 'vitest';
import { openBoard, waitUntil } from './pendantRealtime.ts';

it('delivers one neutral stream to two sessions without sharing probes',async()=>{
  const board=await openBoard();
  const a:number[]=[],b:number[]=[];
  const errors:unknown[]=[];
  const first=board.watch(async s=>{a.push(s.probe);},e=>errors.push(e));
  first.probe(22);
  try{
    await waitUntil(()=>a.length>0);
    const second=board.watch(async s=>{b.push(s.probe);},e=>errors.push(e));
    await waitUntil(()=>b.length>0,500);
    expect(a[0]).toBe(22);
    expect(b[0]).toBe(0);
    first.close();
    second.probe(33);
    await waitUntil(()=>b.includes(33),1800);
    second.close();
    expect(errors).toEqual([]);
  }finally{first.close();await board.close();}
},10000);

it('publishes fresh reports between heartbeats with no Keep input',async()=>{
  const board=await openBoard();
  const times:number[]=[];
  const errors:unknown[]=[];
  const watch=board.watch(async()=>{
    if(board.snapshot().state===3) times.push(performance.now());
  },e=>errors.push(e));
  try {
    await board.start();
    await waitUntil(()=>times.length>=8);
    expect(times[7]!-times[0]!).toBeLessThan(3000);
    expect(errors).toEqual([]);
    expect(await board.write(true)).toBe(true);
    await waitUntil(board.ended);
  } finally {watch.close();await board.close();}
},20000);

it('distinguishes an aged held marker on PC Resume from fresh movement',async()=>{
  const board=await openBoard();
  try {
    await board.start();
    await waitUntil(()=>board.snapshot().progress>0 && (board.velocity()??0)>0);
    expect(await board.write(false)).toBe(true);
    await waitUntil(board.held);
    await waitUntil(()=>board.snapshot().posAge>=725 && board.snapshot().posAge<800);
    const held=board.snapshot();
    board.resume();
    await waitUntil(()=>board.snapshot().state===3);
    const running=board.snapshot();
    expect(running.jobRun).toBe(held.jobRun);
    expect(running.feed).toBeGreaterThan(0);
    expect(board.velocity()).toBe(0);
    expect(running.posAge).toBeGreaterThanOrEqual(held.posAge);
    await waitUntil(()=>(board.velocity()??0)>0 && board.snapshot().posAge<300);
    expect(await board.write(true)).toBe(true);
    await waitUntil(board.ended);
  } finally {await board.close();}
},25000);

it('advances from board reports with no phone polling and stops through MachineSession',async()=>{
  const board=await openBoard();
  try {
    expect(board.firmware).toBe(450.07);
    await board.start();
    await waitUntil(()=>board.snapshot().progress>0 && board.snapshot().feed>0);
    const first=board.snapshot();
    await new Promise(resolve=>setTimeout(resolve,850));
    const next=board.snapshot();
    expect(next.progress).toBeGreaterThan(first.progress);
    expect(next.jobRun).toBe(first.jobRun);
    expect(board.writes()).toMatch(/N\d+ G1/);
    expect(await board.write(false)).toBe(true);
    await waitUntil(()=>board.snapshot().state===4);
    expect(board.snapshot().feed).toBe(0);
    board.resume();
    await waitUntil(()=>board.snapshot().state===3 && board.snapshot().feed>0);
    expect(board.snapshot().jobRun).toBe(first.jobRun);
    expect(await board.write(false)).toBe(true);
    await waitUntil(board.held);
    expect(await board.write(true)).toBe(true);
    await waitUntil(()=>board.ended());
    expect(board.snapshot().jobRun).toBe(0);
    expect(board.snapshot().valid&2).toBe(0);
  } finally {await board.close();}
},25000);
