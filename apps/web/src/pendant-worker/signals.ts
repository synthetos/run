export type Signal={negotiation:number;kind:number;part:number;parts:number;text:string};

function candidates(sdp:string){
  if(!sdp || sdp.length>4096 || /[^\x20-\x7e\r\n]/u.test(sdp)) throw Error('SDP');
  const count=sdp.split(/\r\n|\n|\r/u).filter(line=>line.startsWith('a=candidate:')).length;
  if(count>20) throw Error('ICE');
  return count;
}

export function offerParts(negotiation:number,sdp:string){
  candidates(sdp);
  const parts=Math.ceil(sdp.length/1800);
  return Array.from({length:parts},(_,part)=>{
    const text=sdp.slice(part*1800,(part+1)*1800);
    return {id:84,negotiation,kind:1,part,parts,length:text.length,text};
  });
}

export function localStream(negotiation:number,send:(row:Signal)=>void){
  let count=0,offered=false,ended=false;
  const pending:string[]=[];
  function ice(text:string){
    if(ended) return;
    if(text && (++count>20 || text.length>512 || !/^candidate:[ -~]+$/u.test(text))) throw Error('ICE');
    if(!text) ended=true;
    const row={id:84,negotiation,kind:text?3:4,part:0,parts:1,length:text.length,text};
    send(row);
  }
  return {
    offer(text:string){
      if(offered) throw Error('Offer');
      count=candidates(text);
      offerParts(negotiation,text).forEach(send);
      offered=true;
      pending.forEach(ice);
      pending.length=0;
    },
    candidate(text:string){
      if(offered) return ice(text);
      if(pending.length>=21) throw Error('ICE');
      pending.push(text);
    },
  };
}

export function answerStream(id:number,post:(message:{answer:string}|{candidate:string})=>void){
  const sdp=new Map<number,string>();
  const pending:string[]=[];
  let count=0,size=0,ready=false,ended=false;
  function part(row:Signal){
    if(!row.text || (size && size!==row.parts)) throw Error('Answer');
    size=row.parts;
    if(sdp.has(row.part) && sdp.get(row.part)!==row.text) throw Error('Conflict');
    sdp.set(row.part,row.text);
    if(ready || size!==sdp.size) return;
    const answer=Array.from({length:size},(_,i)=>sdp.get(i)).join('');
    count+=candidates(answer);
    if(count>20) throw Error('ICE');
    ready=true;
    post({answer});
    pending.forEach(candidate=>post({candidate}));
    pending.length=0;
  }
  return (row:Signal)=>{
    if(row.negotiation<id) return;
    if(row.negotiation>id) return 'superseded';
    if(row.kind===2) return part(row);
    if(row.kind===4){
      if(!ready) return 'declined';
      if(!ended) post({candidate:''});
      ended=true;
      return;
    }
    if(ended || row.kind!==3 || ++count>20 || !row.text.startsWith('candidate:')) throw Error('ICE');
    if(ready) post({candidate:row.text});
    else pending.push(row.text);
  };
}
