import type {SessionIntent} from '@synthetos/machine';
import type {controlPhone} from './holdGrant.ts';

type Peer=ReturnType<typeof controlPhone>;
export type Hold={id:number;probe:number;gesture:number;machine:number;dir:number;feed:number;tickSeq:number;challenge:readonly number[]};
type Hooks={
  pendantId:string;n:number;now():number;machine():number;
  request(intent:SessionIntent):{allowed:boolean};
  written?(row:Extract<SessionIntent,{release:true}>):Promise<boolean|'not-needed'>|undefined;
  notify(gesture:number,reason:number|'ended'|'refused'|'late'):void;
};
type Press={row:Hold;gen:number;first:number;until:number;start?:number;latest:number};
const directions=[{}, {x:1},{x:-1},{y:1},{y:-1},{x:1,y:1},{x:1,y:-1},{x:-1,y:1},{x:-1,y:-1},{z:1},{z:-1}] as const;

function permits(row:Hold,live:ReturnType<Peer['live']>){
  if(!live || !Number.isInteger(row.dir) || row.dir<1 || row.dir>10) return false;
  const {capX,capY,capZ,percent}=live;
  const limit=[0,capX,capX,capY,capY,...Array<number>(4).fill(Math.min(capX,capY)),capZ,capZ][row.dir]!;
  return Number.isInteger(row.feed) && row.feed>=1000 && row.feed*Math.max(1,percent/100)<=limit;
}

function newer(probe:number,last:number){
  const delta=(probe-last)&65535;
  return delta>0 && delta<32768;
}

function writeRelease(h:Hooks,owner:{n:number;pendantId:string;gesture:number}){
  const row={intent:'feedhold',release:true,owner} as const;
  if(h.written) return h.written(row);
  h.request(row);
  return undefined;
}

// Per authenticated session, never per path. A release can beat every Hold.
export function phoneHolds(peer:Peer,h:Hooks){
  let highest=0,press:Press|undefined;
  const owner=(gesture:number)=>({pendantId:h.pendantId,n:h.n,gesture});
  function end(reason:number|'ended'|'late'|'refused'='ended'){
    const old=press;
    press=undefined;
    if(!old) return;
    const sent=old.start===undefined?undefined:writeRelease(h,owner(old.row.gesture));
    h.notify(old.row.gesture,reason);
    return sent;
  }
  function release(gesture:number){
    if(gesture<highest) return;
    highest=gesture;
    return end();
  }
  function check(){
    const now=h.now();
    const live=peer.live(now);
    if(!press) return;
    if(press.gen!==live?.gen || !permits(press.row,live) || press.row.machine!==h.machine()) return void end();
    if(now<press.first) return void end();
    if(press.start===undefined){
      if(now-press.first>300) end('late');
    }else if(now>=press.until || now-press.start>=30000) end();
  }
  function apply(p:Press,stamp:number,now:number){
    if(stamp<=p.latest || stamp+250<=now) return;
    p.latest=stamp;
    const {gesture,feed,dir}=p.row;
    const renew=p.start!==undefined;
    p.start??=now;
    const until=p.until=Math.min(stamp+250,p.start+30000);
    const id=owner(gesture);
    const result=h.request(renew?{intent:'jog',renew:true,owner:id,until}:
      {intent:'jog',owner:id,axes:directions[dir]!,feed:Math.floor(feed/1000),distanceMm:null,until});
    if(result.allowed) peer.applied(now);
    else end('refused');
  }
  function accept(row:Hold){
    if(row.gesture<highest || (row.gesture===highest && !press)) return false;
    if(row.gesture>highest) release(row.gesture);
    return !press || newer(row.probe,press.row.probe);
  }
  function receive(row:Hold,path:number){
    check();
    if(!accept(row)) return;
    const now=h.now();
    const before=press;
    const echo=peer.echo(path,row,now);
    const live=peer.live(now);
    if(before && !press) return;
    if(!live || !echo || !permits(row,live) || !row.machine || row.machine!==h.machine()){
      if(press) end('refused');
      else h.notify(row.gesture,'refused');
      return;
    }
    update(row,live.gen,echo,now);
  }
  function update(row:Hold,gen:number,echo:NonNullable<ReturnType<Peer['echo']>>,now:number){
    press??={row:{...row},first:now,gen,until:0,latest:-Infinity};
    if(press.gen!==gen || press.row.dir!==row.dir || press.row.feed!==row.feed) return void end();
    press.row={...row};
    if(!echo.current || (press.start===undefined && echo.age>100)){
      if(press.start!==undefined) end();
      return;
    }
    apply(press,echo.sentAt,now);
  }
  peer.onRelease(end);
  // The session can itself enter a stop or refuse its startup reads.
  function stopped(reason?:number){
    if(!press || press.start===undefined) return;
    const {gesture}=press.row;
    press=undefined;
    h.notify(gesture,reason??'ended');
  }
  return {receive,release,check,end,stopped,get gesture(){return press?.start===undefined?0:press.row.gesture;}};
}
