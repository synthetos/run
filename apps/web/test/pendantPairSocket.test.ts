import {afterEach,expect,it,vi} from 'vitest';
import {open} from '../src/cloud/pendantV2/pairSocket.ts';

class Socket {
  static latest:Socket;
  protocol='run-pendant.v2';
  close=vi.fn();
  onopen?:()=>void;
  onmessage?:(evt:{data:unknown})=>void;
  constructor(){Socket.latest=this;}
}
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

function trial(){
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket',Socket);
  const controller=new AbortController();
  const show=vi.fn();
  const room=open({origin:'https://run.example',signal:controller.signal,show},
    {room:'room',hash:'hash',matrix:[[true]]});
  const ws=Socket.latest;
  ws.onopen!();
  expect(show).toHaveBeenCalledWith([[true]]);
  return {room,ws,show,controller};
}

it.each(['cancel','refused','expiry'])('retires the QR after %s and never reopens it',async fault=>{
  const {room,ws,show,controller}=trial();
  const closed=expect(room.joined()).rejects.toThrow();
  if(fault==='expiry'){
    vi.advanceTimersByTime(119999);
    expect(ws.close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
  } else if(fault==='refused') ws.onmessage!({data:'join-refused'});
  else controller.abort();
  await closed;
  ws.onmessage!({data:'peer-joined'});
  expect(show).toHaveBeenLastCalledWith(null);
  expect(ws.close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('removes the QR on join, then bounds the handshake to ten seconds',async()=>{
  const {room,ws,show}=trial();
  ws.onmessage!({data:'peer-joined'});
  await room.joined();
  expect(show).toHaveBeenLastCalledWith(null);
  const end=expect(room.next()).rejects.toThrow();
  vi.advanceTimersByTime(10000);
  await end;
  expect(ws.close).toHaveBeenCalledOnce();
});
