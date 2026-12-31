// Per capability and direct path. Initial sampling may qualify immediately
// once known. After a breach, require two continuous seconds below 2/3.
function threshold(limit:number){
  let measured=false;
  let recovering=false;
  let since:number|null=null;
  return (age:number|null,now:number)=>{
    if(age!==null) measured=true;
    if(age===null || !Number.isFinite(age) || age<0 || age>limit){
      since=null;
      recovering=measured;
      return false;
    }
    if(!recovering) return true;
    if(age*3>limit*2){
      since=null;
      return false;
    }
    since??=now;
    if(now-since<2000) return false;
    recovering=false;
    return true;
  };
}

export class LinkQuality {
  readonly #hold=threshold(100);
  readonly #wheel=threshold(200);
  readonly #command=threshold(1000);

  observe(samples:readonly number[],now:number,pending:readonly number[]=[]){
    // Outstanding probes may disqualify a link, never establish it.
    function age(limit:number){
      if(samples.length<20) return null;
      const values=samples.concat(pending.filter(ms=>ms>limit)).sort((a,b)=>a-b);
      return values[Math.ceil(values.length*.95)-1]!;
    }
    return {hold:this.#hold(age(100),now),wheel:this.#wheel(age(200),now),command:this.#command(age(1000),now)};
  }
}
