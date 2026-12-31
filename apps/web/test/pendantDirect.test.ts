import {it,expect,vi} from 'vitest';
import {offerParts,answerStream,localStream} from '../src/pendant-worker/signals.ts';
import {directPage,pagePeer,supported} from '../src/cloud/pendantV2/directPage.ts';
import {pack,unpack} from '../../../packages/pendant-wire/src/packing.ts';

const sdp='v=0\r\n'+'a'.repeat(1794)+'\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';
const candidate='candidate:0 1 udp 2 example.local 50000 typ host';
const answer=(text:string)=>offerParts(1,text).map(p=>({...p,id:37,kind:2}));
it('splits even across CRLF, accepts reordered identical copies and rejects conflicts',()=>{
  const parts=offerParts(1,sdp);
  expect(parts.map(p=>p.length)).toEqual([1800,sdp.length-1800]);
  for(const part of parts){
    const ctx={channel:'relay',features:4,from:'pc',axes:0} as const;
    expect(unpack(ctx,pack(ctx,[part])!)).toEqual([part]);
  }
  const [a,b]=answer(sdp),got=vi.fn();
  const accept=answerStream(1,got);
  accept(b!);accept(b!);accept(a!);accept(a!);
  expect(got.mock.calls).toEqual([[{answer:sdp}]]);
  expect(()=>accept({...a!,text:'other'})).toThrow();
  expect(()=>offerParts(1,'x'.repeat(4097))).toThrow();
  expect(offerParts(1,'x'.repeat(4096))).toHaveLength(3);
});
it('counts both embedded and trickled candidates, queues before Answer, and observes End',()=>{
  const got=vi.fn(),accept=answerStream(1,got);
  const ice={negotiation:1,kind:3,text:candidate,parts:1,part:0};
  accept(ice);
  expect(got).not.toHaveBeenCalled();
  const text=sdp+'a='+candidate+'\r\n';
  answer(text).forEach(accept);
  expect(got.mock.calls).toEqual([[{answer:text}],[{candidate}]]);
  for(let i=0;i<18;i++) accept(ice);
  expect(()=>accept(ice)).toThrow();
  const next=answerStream(2,got);
  expect(next(ice)).toBeUndefined();
  expect(next({...ice,negotiation:2,kind:4,text:''})).toBe('declined');
});
function page(){
  const channels: {label:string;init:RTCDataChannelInit;close:ReturnType<typeof vi.fn>}[]=[];
  const close=vi.fn(),setRemoteDescription=vi.fn(async()=>{}),addIceCandidate=vi.fn(async()=>{});
  const peer={close,setRemoteDescription,addIceCandidate,
    createDataChannel(label:string,init:RTCDataChannelInit){
      const c={label,init,close:vi.fn()};channels.push(c);return c;
    },
    createOffer:async()=>({type:'offer',sdp}),setLocalDescription:async()=>{}};
  return {peer,channels,close};
}
it('limits the broker to staging Chrome 130 or newer',()=>{
  const site=new URL('https://staging.run.synthetos.com');
  expect(supported(site,'Chrome/130.0')).toBe(true);
  expect(supported(site,'Chrome/129.0')).toBe(false);
  for(const url of ['http://staging.run.synthetos.com','https://staging.run.synthetos.com:8443']){
    expect(supported(new URL(url),'Chrome/130.0')).toBe(false);
  }
  expect(supported(new URL('https://run.synthetos.com'),'Chrome/150.0')).toBe(false);
});
it.each([true,false])('hands off all three channels in the creation task, transfer fails=%s',async fail=>{
  const {channels,peer,close}=page();
  const send=vi.fn((data:unknown,transfer?:unknown[])=>{if(fail && transfer) throw Error('transfer');});
  const port={postMessage:send,close:vi.fn()} as unknown as MessagePort;
  const create=vi.fn(()=>peer as unknown as RTCPeerConnection);
  const dispose=pagePeer(port,create);
  expect(create).toHaveBeenCalledWith({iceServers:[]});
  expect(channels.map(c=>[c.label,c.init])).toEqual([
    ['rt',{ordered:false,maxRetransmits:0}],['cmd',{ordered:true}],['bulk',{ordered:true}],
  ]);
  expect(send.mock.calls[0]![1]).toEqual(channels);
  if(fail){
    for(const c of channels) expect(c.close).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  }else{
    await vi.waitFor(()=>expect(send).toHaveBeenCalledWith({offer:sdp}));
    dispose();
    expect(close).toHaveBeenCalledOnce();
  }
});
it('hands lifecycle changes and network changes to the staging worker and detaches',()=>{
  const doc=Object.assign(new EventTarget(),{wasDiscarded:true});
  const win=new EventTarget(),postMessage=vi.fn();
  vi.stubGlobal('document',doc);
  vi.stubGlobal('window',win);
  vi.stubGlobal('location',new URL('https://staging.run.synthetos.com'));
  vi.stubGlobal('navigator',{userAgent:'Chrome/130.0'});
  vi.stubGlobal('RTCPeerConnection',vi.fn());
  vi.stubGlobal('MessageChannel',class {port1={postMessage,close(){}};port2={};});
  try{
    const close=directPage({postMessage:vi.fn()} as unknown as Worker);
    doc.dispatchEvent(new Event('freeze'));
    doc.dispatchEvent(new Event('resume'));
    win.dispatchEvent(new Event('online'));
    close();
    win.dispatchEvent(new Event('online'));
    expect(postMessage.mock.calls.flat()).toEqual(['discarded','freeze','resume','network']);
  }finally{vi.unstubAllGlobals();}
});
it('filters both directions of embedded and trickled ICE without exposing addresses in measurements',()=>{
  const bad=candidate.replace('example.local','203.0.113.5');
  const mixed='v=0\r\na='+bad+'\r\na='+candidate+'\r\n';
  const clean='v=0\r\na='+candidate+'\r\n';
  const sent=vi.fn(),got=vi.fn();
  const out=localStream(1,sent);
  out.candidate(bad);
  out.offer(mixed);
  out.candidate(candidate);
  expect(sent.mock.calls.map(([r])=>r.text)).toEqual([clean,candidate]);
  const incoming=answerStream(1,got);
  const ice={negotiation:1,kind:3,text:bad,parts:1,part:0};
  incoming(ice);
  incoming({...ice,kind:2,text:mixed});
  incoming({...ice,text:candidate});
  expect(got.mock.calls).toEqual([[{answer:clean}],[{candidate}]]);
  const details=performance.getEntriesByName('pendant-answer').map(e=>(e as PerformanceMark).detail);
  // The raw size limit counts two embedded and two trickled candidates, even those dropped.
  expect(details).toEqual([{length:mixed.length,candidates:4}]);
  const offers=performance.getEntriesByName('pendant-offer').map(e=>(e as PerformanceMark).detail);
  expect(offers).toEqual(details);
});
function provisional(hung=false){
  const {peer,close}=page();
  const remote={type:'prflx',address:'redacted-ip.invalid'};
  const ice={getSelectedCandidatePair:()=>({local:{type:'host',address:'192.168.1.2'},remote}),
    onselectedcandidatepairchange:vi.fn()};
  const stats=new Map<string,unknown>([
    ['transport',{type:'transport',selectedCandidatePairId:'pair'}],
    ['pair',{type:'candidate-pair',remoteCandidateId:'phone'}],
    ['unselected',{type:'remote-candidate',candidateType:'host'}],
    ['phone',{type:'remote-candidate',candidateType:'prflx'}],
  ]);
  const pc=Object.assign(peer,{connectionState:'connected',onconnectionstatechange:vi.fn(),
    getStats:vi.fn(async()=>hung?new Promise(()=>{}):stats),sctp:{transport:{iceTransport:ice}}});
  const send=vi.fn();
  const port={postMessage:send,close:vi.fn()} as unknown as MessagePort;
  const dispose=pagePeer(port,()=>pc as unknown as RTCPeerConnection);
  pc.onconnectionstatechange();
  return {port,send,close,dispose,remote,stats,ice};
}
it('waits for the selected remote host in stats and checks again after migration',async()=>{
  vi.useFakeTimers();
  const {port,send,close,dispose,stats,ice}=provisional();
  try{
    await vi.advanceTimersByTimeAsync(900);
    expect(close).not.toHaveBeenCalled();
    port.onmessage!({data:{candidate:''}} as MessageEvent);
    await vi.advanceTimersByTimeAsync(1400);
    expect(send).not.toHaveBeenCalledWith({pairOk:true});
    stats.set('phone',{type:'remote-candidate',candidateType:'host'});
    await vi.advanceTimersByTimeAsync(300);
    expect(send).toHaveBeenCalledWith({pairOk:true});
    stats.set('phone',{type:'remote-candidate',candidateType:'prflx'});
    ice.onselectedcandidatepairchange();
    expect(send).toHaveBeenLastCalledWith({pairOk:false});
    await vi.advanceTimersByTimeAsync(1999);
    expect(close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(close).toHaveBeenCalledOnce();
  }finally{dispose();vi.useRealTimers();}
});
it.each(['relay','srflx'])('fails immediately on a selected %s',type=>{
  const {remote,ice,close}=provisional();
  remote.type=type;
  ice.onselectedcandidatepairchange();
  expect(close).toHaveBeenCalledOnce();
});
it('fails after two seconds even when getStats never settles',async()=>{
  vi.useFakeTimers();
  const {close,dispose,port}=provisional(true);
  try{
    port.onmessage!({data:{candidate}} as MessageEvent);
    await vi.advanceTimersByTimeAsync(2000);
    expect(close).toHaveBeenCalledOnce();
  }finally{dispose();vi.useRealTimers();}
});
