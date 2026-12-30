/** @jsxImportSource preact */
import {render} from 'preact';
import {PairPopover} from '../../src/pendant/PairPopover.tsx';
import type {PairState} from '../../src/pendant/pcPairing.ts';
import '../../src/styles/tokens.css';
import '../../src/pendant/pairing.css';

if(location.origin!=='http://127.0.0.1:39729') throw new Error('Local fixture only');
const root=document.querySelector('main')!;
root.style.cssText='display:grid;place-items:center;height:95vh;background:var(--sheet);font-family:system-ui';
function display(state:PairState,act:()=>void) {
  render(<PairPopover state={state} act={act}/>,root);
}
function idle(){
  render(<button type="button" onClick={pair}>Pair pendant</button>,root);
}
function pair(){
  const worker=new Worker(new URL('./pair.worker.ts',import.meta.url),{type:'module'});
  let timer:ReturnType<typeof setInterval>;
  const stop=()=>{
    clearInterval(timer);
    worker.onmessage=null;
    worker.onerror=null;
    worker.postMessage('cancel');
    idle();
  };
  display({phase:'opening'},stop);
  const until=performance.now()+120000;
  worker.onmessage=({data})=>{
    clearInterval(timer);
    if(data.phase==='qr'){
      const tick=()=>display({...data,seconds:Math.max(0,Math.ceil((until-performance.now())/1000))},stop);
      tick();
      timer=setInterval(tick,1000);
    } else if(data.phase==='compare'){
      display({...data,answer:(yes:boolean)=>{
        display({phase:'pairing'},stop);
        worker.postMessage(yes);
      }},stop);
    } else display(data,data.phase==='notSaved'||data.phase==='disconnected'?pair:stop);
  };
  worker.onerror=()=>{clearInterval(timer);worker.terminate();display({phase:'notSaved'},pair);};
  worker.postMessage('start');
}
idle();
