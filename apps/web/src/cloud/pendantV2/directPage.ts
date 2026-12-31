import {pairCheck} from './pairCheck.ts';

export function supported(site:Pick<Location,'protocol'|'host'>,agent:string){
  const version=/\bChrome\/(\d+)\./.exec(agent);
  return site.protocol==='https:' && site.host==='staging.run.synthetos.com' && Number(version?.[1])>=130;
}

type Factory=(config:RTCConfiguration)=>RTCPeerConnection;

// The page owns only the peer connection and SDP. All channel payloads
// and session secrets stay in the pendant worker.
export function pagePeer(port:MessagePort,create:Factory,ended:(fn:()=>void)=>void=()=>{}){
  let pc:RTCPeerConnection|undefined;
  let closed=false;
  let pair:ReturnType<typeof pairCheck>|undefined;
  const channels:RTCDataChannel[]=[];
  function close(){
    if(closed) return;
    closed=true;
    pair?.close();
    ended(close);
    port.close();
    for(const c of channels) c.close();
    pc?.close();
  }
  function fail(){
    if(!closed) port.postMessage({failed:true});
    close();
  }
  try{
    pc=create({iceServers:[]});
    channels.push(pc.createDataChannel('rt',{ordered:false,maxRetransmits:0}));
    channels.push(pc.createDataChannel('cmd',{ordered:true}));
    channels.push(pc.createDataChannel('bulk',{ordered:true}));
    port.postMessage({channels:[...channels]},[...channels]);
    channels.length=0;
    pair=pairCheck(pc,port,fail);
    negotiate(pc,port,{close,fail,pair});
  }catch{fail();}
  return close;
}

function negotiate(pc:RTCPeerConnection,port:MessagePort,hooks:{close:()=>void;fail:()=>void;pair:ReturnType<typeof pairCheck>}){
  const {close,fail,pair}=hooks;
  let tail=Promise.resolve();
  port.onmessage=({data})=>{
    if(data?.close) return close();
    if(typeof data?.candidate==='string') pair.candidate();
    tail=tail.then(async()=>{
      if(typeof data?.answer==='string') await pc.setRemoteDescription({type:'answer',sdp:data.answer});
      else if(typeof data?.candidate==='string') await pc.addIceCandidate({candidate:data.candidate,sdpMLineIndex:0});
    }).catch(fail);
  };
  pc.onconnectionstatechange=()=>{
    if(pc.connectionState==='connected') pair.check();
    if(['closed','failed','disconnected'].includes(pc.connectionState)) fail();
  };
  pc.onicecandidate=({candidate})=>port.postMessage({candidate:candidate?.candidate??''});
  void pc.createOffer().then(async offer=>{
    await pc.setLocalDescription(offer);
    port.postMessage({offer:offer.sdp});
  }).catch(fail);
}

export function directPage(worker:Worker){
  if(typeof RTCPeerConnection==='undefined' || !supported(location,navigator.userAgent)) return ()=>{};
  const {port1,port2}=new MessageChannel();
  const peers=new Set<()=>void>();
  port1.onmessage=({ports})=>{
    const link=ports[0];
    if(!link) return;
    if(peers.size>=4){link.postMessage({failed:true});link.close();return;}
    let failed=false;
    const dispose=pagePeer(link,init=>new RTCPeerConnection(init),fn=>{failed=true;peers.delete(fn);});
    if(!failed) peers.add(dispose);
  };
  const network=()=>port1.postMessage('network');
  const life=(event:Event)=>port1.postMessage(event.type);
  window.addEventListener('online',network);
  document.addEventListener('freeze',life);
  document.addEventListener('resume',life);
  worker.postMessage({kind:'direct-page'},[port2]);
  if((document as Document & {wasDiscarded?:boolean}).wasDiscarded) port1.postMessage('discarded');
  return ()=>{
    window.removeEventListener('online',network);
    document.removeEventListener('freeze',life);
    document.removeEventListener('resume',life);
    port1.close();
    for(const dispose of peers) dispose();
  };
}
