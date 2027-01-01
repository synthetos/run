// Shared pairing dialog and chip copy.
export const words={
  firmware:'Moving from a phone needs TinyG 450.09 or later.',
  controlling:'A phone has control.',inControl:'In control',watch:'Watch',
  need:'No app yet?',install:'How to get Run Pendant',
  pair:'Pair a phone',phones:'Phones',another:'Pair another phone',remove:'Remove',
  full:'Remove a phone first.',elsewhere:'Pairing is open in another Run window.',
  code:'Pairing code',scan:'Scan',lead:'Open Run Pendant on your phone and tap Scan.',
  camera:"Or point the phone's camera at the code.",busy:'Pairing…',
  question:'Enter the six digits shown on your phone.',check:'Check the number on your phone.',
  tries:(left:number)=>left===1?'1 try left':'2 tries left',
  wrong:'Wrong number three times.',twice:'This code was scanned twice.',
  submit:'Pair phone',close:'Close',cancel:'Cancel',retry:'New code',
  connect:'Connect your machine here. Your phone will show it.',connected:'Your phone now shows this machine.',
  expired:'This code ran out.',again:'Get a new code and scan it within two minutes.',
  notSaved:'Pairing not saved.',
  date:(at:number)=>'Paired '+new Date(at).toLocaleDateString('en-GB',{day:'numeric',month:'short'}),
  iphone:'iPhone',android:'Android phone',
  paired:(name:string)=>'Paired with '+device(name),
  count:(n:number)=>n+' of 4',
  ends:(n:number)=>'Ends in '+Math.floor(n/60)+':'+String(n%60).padStart(2,'0'),
};
export function device(name:string){
  if(name==='Run app on iPhone') return words.iphone;
  return name==='Run app on Android'?words.android:name;
}
export function lastUsed(at:number){
  const date=new Date(at);
  return 'Last used '+(date.toDateString()===new Date().toDateString()
    ? 'today at '+date.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})
    : date.toLocaleDateString('en-GB',{day:'numeric',month:'short'}));
}
