// A room can outlive several provisional viewers. A late confirmation must
// never advance a different one's counter or send it the previous grants.
export function admission(retire:()=>void){
  let offer:{id:string;send:(answer:string)=>void}|undefined;
  let awaiting:{resolve:()=>void;reject:(error:Error)=>void}|undefined;
  function clear(){
    offer=undefined;
    awaiting?.reject(new Error('Candidate retired'));
    awaiting=undefined;
  }
  function message(text:string,send:(answer:string)=>void){
    const id=text.slice(text.indexOf(':')+1);
    if(text.startsWith('left:')){
      if(offer?.id===id) retire();
      return;
    }
    if(offer) retire();
    offer={id,send};
  }
  function reply(bytes:Uint8Array){
    if(!offer) throw new Error('Missing candidate');
    return new Uint8Array([...new TextEncoder().encode('reply:'+offer.id+':'),...bytes]);
  }
  function confirm(){
    return new Promise<void>((resolve,reject)=>{
      if(!offer || awaiting) throw new Error('Missing candidate');
      awaiting={resolve,reject};
      offer.send('confirm:'+offer.id);
    });
  }
  function joined(){
    awaiting?.resolve();
    awaiting=undefined;
    offer=undefined;
  }
  return {clear,message,reply,confirm,joined};
}
