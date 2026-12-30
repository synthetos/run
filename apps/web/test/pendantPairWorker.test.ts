import {afterEach,expect,it,vi} from 'vitest';

const grant=vi.hoisted(()=>vi.fn());
const pair=vi.hoisted(()=>vi.fn());
const load=vi.hoisted(()=>vi.fn());
vi.mock('../src/cloud/account.ts',()=>({readSession:grant}));
vi.mock('../src/cloud/pendantV2/pairBook.ts',()=>({PairBook:class {load=load;}}));
vi.mock('../src/cloud/pendantV2/browserPairs.ts',()=>({browserPairs:()=>({})}));
vi.mock('../src/pendant-worker/pairAndroid.ts',()=>({pairAndroid:pair}));

afterEach(()=>{vi.unstubAllGlobals();vi.resetAllMocks();vi.resetModules();});
const eligible={signedIn:{subject:'a',pendantV2:true,canConnect:true}};
async function setup(held=false,origin='https://staging.run.synthetos.com'){
  const post=vi.fn();
  const request=vi.fn((_name:string,_options:unknown,run:()=>Promise<void>)=>run());
  vi.stubGlobal('postMessage',post);
  vi.stubGlobal('onmessage',undefined);
  vi.stubGlobal('navigator',{locks:{query:async()=>({held:held?[{name:'synthetos-pendant:a'}]:[]}),request}});
  vi.stubGlobal('location',new URL(origin));
  grant.mockResolvedValue(eligible);
  load.mockResolvedValue(null);
  pair.mockImplementation(async(_,ui)=>{
    ui.show([[true]]);
    ui.show(null);
    if(!await ui.compare('000041',2)) throw new Error('Declined');
    return {name:'Run app on iPhone'};
  });
  await import('../src/pendant-worker/pair.worker.ts');
  function send(data:unknown){
    const receive=globalThis.onmessage as (event:MessageEvent)=>void;
    receive(new MessageEvent('message',{data}));
  }
  const start=()=>send({subject:'a'});
  return {post,start,send,request};
}

it.each(['production','account','other tab','full'])('opens no QR for %s',async reason=>{
  const {post,start}=await setup(reason==='other tab',reason==='production'?'https://run.synthetos.com':undefined);
  if(reason==='account') grant.mockResolvedValue({signedIn:null});
  if(reason==='full') load.mockResolvedValue({peers:Array(4)});
  start();
  const phase=reason==='other tab'?'elsewhere':reason==='full'?'full':'notSaved';
  await vi.waitFor(()=>expect(post).toHaveBeenCalledWith({phase}));
  expect(pair).not.toHaveBeenCalled();
});

function blockedLock(_name:string,options:unknown){
  const {signal}=options as {signal:AbortSignal};
  return new Promise<void>((_,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  });
}

it('reports a lock taken after query when the waiting request expires',async()=>{
  const {post,start,request}=await setup();
  request.mockImplementationOnce(blockedLock);
  vi.useFakeTimers();
  try{
    start();
    await vi.advanceTimersByTimeAsync(10000);
    expect(post.mock.calls).toEqual([[{phase:'elsewhere'}]]);
    expect(pair).not.toHaveBeenCalled();
  }finally{vi.useRealTimers();}
});

it.each(['yes','no','signout'])('rechecks the same account before confirming %s',async choice=>{
  const {post,start,send,request}=await setup();
  start();start();
  await vi.waitFor(()=>expect(post).toHaveBeenLastCalledWith({phase:'compare',kind:2,code:'000041'}));
  expect(post.mock.calls.slice(0,2)).toEqual([[{phase:'qr',matrix:[[true]]}],[{phase:'pairing'}]]);
  expect(request).toHaveBeenCalledOnce();
  if(choice==='signout') grant.mockResolvedValue({signedIn:null});
  send(choice!=='no');
  await vi.waitFor(()=>expect(post).toHaveBeenLastCalledWith(choice==='yes'
    ?{phase:'saved',names:['Run app on iPhone']}:{phase:'notSaved'}));
  expect(pair).toHaveBeenCalledOnce();
  expect(grant).toHaveBeenCalledTimes(choice==='no'?1:2);
});
