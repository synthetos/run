// Restrict ICE destinations. These checks do not establish proximity or grant control.
function localV6(address:string){
  if(!/^(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/iu.test(address)) return false;
  const sides=address.split('::');
  const words=sides.flatMap(side=>side?side.split(':'):[]);
  if(sides.length===1?words.length!==8:sides.length!==2 || words.length>=8) return false;
  return words.every(w=>/^[0-9a-f]{1,4}$/iu.test(w));
}

export function localHost(address:string){
  if(!address || address.length>254) return false;
  if(address.includes(':')) return localV6(address);
  const parts=address.replace(/\.$/u,'').split('.');
  if(parts.length>1 && parts.at(-1)?.toLowerCase()==='local'){
    return parts.every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(s));
  }
  return !address.endsWith('.') && localV4(parts);
}

function localV4(parts:string[]){
  if(parts.length!==4 ||
      !parts.every(p=>/^(?:0|[1-9][0-9]{0,2})$/u.test(p) && Number(p)<=255)) return false;
  const a=Number(parts[0]),b=Number(parts[1]);
  return a===10 || (a===172 && b>=16 && b<=31) || (a===192 && b===168) || (a===169 && b===254);
}

export function localPair(pair:RTCIceCandidatePair|null){
  const host=(c?:RTCIceCandidate)=>c?.type==='host' && !!c.address && localHost(c.address);
  // A provisional remote candidate must still resolve to a filtered host in stats.
  return !!pair && host(pair.local) && (pair.remote?.type==='prflx' || host(pair.remote));
}

export function hostCandidate(text:string){
  if(!/^candidate:[ -~]+$/u.test(text)) return false;
  const fields=text.split(/ +/u);
  if(fields[6]!=='typ' || fields[7]!=='host' || !localHost(fields[4]??'')) return false;
  return !fields.slice(8).some(f=>['typ','raddr','rport'].includes(f.toLowerCase()));
}
