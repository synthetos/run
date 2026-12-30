import {pairAndroid} from '../../src/pendant-worker/pairAndroid.ts';
import {browserPairs} from '../../src/cloud/pendantV2/browserPairs.ts';
import {PairBook} from '../../src/cloud/pendantV2/pairBook.ts';
import {watchOnce} from './watch.ts';

if(location.origin!=='http://127.0.0.1:39729') throw new Error('Local fixture only');
const control=new AbortController();
// The virtual-clock test harness uses Node's setImmediate for a task turn.
Object.assign(globalThis,{setImmediate:(fn:()=>void)=>setTimeout(fn,0)});
const book=new PairBook(browserPairs(),'pc',()=> 'local');
let answer:((yes:boolean)=>void)|undefined;
let started=false;
globalThis.onmessage=({data})=>{
  if(data==='cancel') return control.abort();
  if(typeof data==='boolean') return answer?.(data);
  if(started || data!=='start') return;
  started=true;
  void pairAndroid(book,{
    origin:'http://127.0.0.1:39727',name:'Run app on Android',pcName:'Mac',
    signal:control.signal,
    show:matrix=>postMessage(matrix?{phase:'qr',matrix,refused:false}:{phase:'pairing'}),
    compare:code=>new Promise(resolve=>{answer=resolve;postMessage({phase:'compare',code});}),
  }).then(async peer=>{
    postMessage({phase:'paired'});
    try {await watchOnce(book,peer.id);} catch {postMessage({phase:'disconnected'});}
  },()=>postMessage({phase:'notSaved'}))
    .finally(()=>globalThis.close());
};
