import {afterEach,expect,it,vi} from 'vitest';

const grant=vi.hoisted(()=>vi.fn());
const pair=vi.hoisted(()=>vi.fn());
const read=vi.hoisted(()=>vi.fn());
const load=vi.hoisted(()=>vi.fn());
const remove=vi.hoisted(()=>vi.fn());
vi.mock('../src/cloud/account.ts',()=>({readSession:grant}));
vi.mock('../src/cloud/pendantV2/pairBook.ts',()=>({PairBook:class {load=load;remove=remove;}}));
vi.mock('../src/cloud/pendantV2/browserPairs.ts',()=>({browserPairs:()=>({read})}));
vi.mock('../src/pendant-worker/pairAndroid.ts',()=>({pairAndroid:pair}));

afterEach(()=>{vi.unstubAllGlobals();vi.resetAllMocks();vi.resetModules();});
const eligible={signedIn:{subject:'a',pendantV2:true,canConnect:true}};
async function setup(held=false,origin='https://staging.run.synthetos.com'){
  const post=vi.fn();
  const request=vi.fn((_name:string,_options:unknown,run:()=>Promise<void>)=>run());
  vi.stubGlobal('postMessage',({ticket,...event}:{ticket:number})=>post(event,ticket));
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
  const start=()=>{send({subject:'a'});send({ticket:1,start:true});};
  return {post,start,send,request};
}

it.each(['production','account','other tab','full'])('opens no QR for %s',async reason=>{
  const {post,start}=await setup(reason==='other tab',reason==='production'?'https://run.synthetos.com':undefined);
  if(reason==='account') grant.mockResolvedValue({signedIn:null});
  if(reason==='full') load.mockResolvedValue({peers:Array(4)});
  start();
  const phase=reason==='other tab'?'elsewhere':reason==='full'?'full':'notSaved';
  await vi.waitFor(()=>expect(post).toHaveBeenCalledWith({phase},1));
  expect(pair).not.toHaveBeenCalled();
});

it.each(['remove','cancel','account','failure'])('binds the list action to its ticket, peer and account: %s',async mode=>{
  const {post,start,send}=await setup();
  const peers=['one','two','three','four'].map((id,i)=>({id,state:'confirmed',name:'Run app on iPhone',lastUsedAt:i+1}));
  load.mockResolvedValue({peers});
  remove.mockImplementation(async()=>{
    if(mode==='failure') throw new Error('storage');
    peers.splice(1,1);
  });
  start();
  await vi.waitFor(()=>expect(post).toHaveBeenCalledWith({
    phase:'list',revision:1,full:true,rows:peers.map(({name,lastUsedAt})=>({name,lastUsedAt})),
  },1));
  expect(pair).not.toHaveBeenCalled();
  if(mode==='account') grant.mockResolvedValue({signedIn:null});
  if(mode==='cancel') send({ticket:1,cancel:true});
  const action={ticket:1,revision:1,index:1};
  send({...action,ticket:0});
  send(action);
  send(action);
  if(mode==='cancel') await new Promise(resolve=>setTimeout(resolve,0));
  else if(mode==='remove'){
    await vi.waitFor(()=>expect(post).toHaveBeenCalledWith(expect.objectContaining({phase:'list',revision:2,full:false}),1));
    send(action);
    send({...action,index:-1,revision:2});
    await vi.waitFor(()=>expect(pair).toHaveBeenCalledOnce());
  }else if(mode==='failure'){
    await vi.waitFor(()=>expect(post).toHaveBeenCalledWith({
      phase:'list',revision:2,full:true,rows:peers.map(({name,lastUsedAt})=>({name,lastUsedAt})),
    },1));
    expect(pair).not.toHaveBeenCalled();
    send({ticket:1,cancel:true});
  }else await vi.waitFor(()=>expect(post).toHaveBeenCalledWith({phase:'notSaved'},1));
  if(mode==='remove'||mode==='failure'){
    expect(remove).toHaveBeenCalledExactlyOnceWith('two');
  }else expect(remove).not.toHaveBeenCalled();
});

function blockedLock(_name:string,options:unknown){
  const {signal}=options as {signal:AbortSignal};
  return new Promise<void>((_,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  });
}

it('reports contention to the dialog but keeps the lock request queued for takeover',async()=>{
  const {post,start,request}=await setup();
  let grantLock!:()=>Promise<void>;
  request.mockImplementationOnce((name,options,run)=>{
    grantLock=run;
    return blockedLock(name,options);
  });
  vi.useFakeTimers();
  try{
    start();
    await vi.advanceTimersByTimeAsync(10000);
    expect(post.mock.calls).toEqual([[{phase:'elsewhere'},1]]);
    expect(pair).not.toHaveBeenCalled();
    void grantLock();
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledOnce();
  }finally{vi.useRealTimers();}
});

it('checks the account again when the queued lock is granted',async()=>{
  const {post,start}=await setup(true);
  grant.mockResolvedValueOnce(eligible).mockResolvedValue({signedIn:null});
  start();
  await vi.waitFor(()=>expect(post).toHaveBeenCalledWith({restart:true},undefined));
  expect(load).not.toHaveBeenCalled();
});

it('does not blame another tab for failed storage and asks for a restart',async()=>{
  const {post,start}=await setup();
  load.mockRejectedValue(new Error('storage'));
  start();
  await vi.waitFor(()=>expect(post).toHaveBeenCalledWith({phase:'notSaved'},1));
  expect(post).toHaveBeenCalledWith({restart:true},undefined);
});

it.each(['yes','signout'])('rechecks the same account before confirming %s',async choice=>{
  const {post,start,send,request}=await setup();
  start();start();
  await vi.waitFor(()=>expect(post).toHaveBeenLastCalledWith({phase:'digits',left:3},1));
  expect(post.mock.calls.slice(0,2)).toEqual([[{phase:'qr',matrix:[[true]]},1],[{phase:'pairing'},1]]);
  expect(request).toHaveBeenCalledOnce();
  if(choice==='signout') grant.mockResolvedValue({signedIn:null});
  send({ticket:1,digits:'000041'});
  await vi.waitFor(()=>expect(post).toHaveBeenLastCalledWith(choice==='yes'
    ?{phase:'saved',names:['Run app on iPhone']}:{phase:'notSaved'},1));
  expect(pair).toHaveBeenCalledOnce();
  expect(grant).toHaveBeenCalledTimes(3);
});

it('reports the pairing was not saved on phone cancellation',async()=>{
  const {post,start}=await setup();
  pair.mockRejectedValue(new Error('Declined'));
  start();
  await vi.waitFor(()=>expect(post).toHaveBeenCalledWith({phase:'notSaved'},1));
});

it('keeps the same host across cancelled and completed dialogs and ignores stale answers',async()=>{
  const {send,post,request}=await setup();
  send({subject:'a'});
  await vi.waitFor(()=>expect(load).toHaveBeenCalledOnce());
  expect(pair).not.toHaveBeenCalled();
  for(const ticket of [1,2,3]){
    send({ticket,start:true});
    await vi.waitFor(()=>expect(post).toHaveBeenLastCalledWith(expect.objectContaining({phase:'digits'}),ticket));
    send({ticket:ticket-1,digits:'000041'});
    send(ticket===1?{ticket,cancel:true}:{ticket,digits:'000041'});
    if(ticket!==1) await vi.waitFor(()=>expect(post).toHaveBeenLastCalledWith(expect.objectContaining({phase:'saved'}),ticket));
  }
  expect(request).toHaveBeenCalledOnce();
  expect(pair).toHaveBeenCalledTimes(3);
});

it('closes the live room when only the dialog reload confirms removal',async()=>{
  const {send,post}=await setup();
  const {generate}=await import('../src/cloud/pendantV2/crypto.ts');
  const close=vi.fn();
  const local=await generate();
  const peer={id:'stable',state:'confirmed',kind:2,name:'iPhone',
    pub:(await generate()).pub,h:new Uint8Array(32),n:1,lastUsedAt:Date.now()};
  vi.stubGlobal('fetch',async()=>Response.json({pendantV2:true,account:{subject:'a',canConnect:true}}));
  vi.stubGlobal('WebSocket',function socket(){return {close};});
  load.mockResolvedValue({local,peers:[peer]});
  remove.mockImplementationOnce(async()=>{
    load.mockRejectedValueOnce(new Error('host read failed')).mockResolvedValue({local,peers:[]});
    throw new Error('committed before error');
  });
  send({subject:'a',watch:true});
  await vi.waitFor(()=>expect(post).toHaveBeenCalledWith({ready:true},undefined));
  send({ticket:1,start:true});
  await vi.waitFor(()=>expect(post).toHaveBeenCalledWith(expect.objectContaining({phase:'list',revision:1}),1));
  expect(close).not.toHaveBeenCalled();
  send({ticket:1,revision:1,index:0});
  await vi.waitFor(()=>expect(post).toHaveBeenCalledWith({phase:'list',revision:2,rows:[],full:false},1));
  expect(remove).toHaveBeenCalledExactlyOnceWith('stable');
  expect(load).toHaveBeenCalledTimes(4);
  expect(close).toHaveBeenCalledOnce();
  send({ticket:1,cancel:true});
});

it('never dials stored peers from a pairing-only tab',async()=>{
  const {send}=await setup();
  const dial=vi.fn();
  vi.stubGlobal('fetch',dial);
  const {generate}=await import('../src/cloud/pendantV2/crypto.ts');
  load.mockResolvedValue({local:await generate(),peers:[{id:'stable',state:'confirmed',kind:2,
    pub:(await generate()).pub,h:new Uint8Array(32),n:1,lastUsedAt:Date.now()}]});
  send({subject:'a'});
  await vi.waitFor(()=>expect(load).toHaveBeenCalledOnce());
  await new Promise(resolve=>setTimeout(resolve,50));
  expect(dial).not.toHaveBeenCalled();
});

it.each(['startup','confirmation'])('opens the stored session at %s without another dialog',async when=>{
  const {generate}=await import('../src/cloud/pendantV2/crypto.ts');
  const {send,post}=await setup();
  const dial=vi.fn();
  vi.useFakeTimers();
  try{
  vi.stubGlobal('fetch',async()=>Response.json({pendantV2:true,account:{subject:'a',canConnect:true}}));
  vi.stubGlobal('WebSocket',function socket(url:string){
    dial(new URL(url).pathname);
    return {close(){}};
  });
  const snapshot={local:await generate(),peers:[{id:'stable',state:'confirmed',kind:2,
    pub:(await generate()).pub,h:new Uint8Array(32),n:1,lastUsedAt:Date.now()}]};
  if(when==='startup'){
    load.mockResolvedValue(snapshot);
    send({subject:'a',watch:true});
  }else{
    send({subject:'a',watch:true});
    send({ticket:1,start:true});
    await vi.waitFor(()=>expect(post).toHaveBeenCalledWith(expect.objectContaining({phase:'digits'}),1));
    load.mockResolvedValue(snapshot);
    send({ticket:1,digits:'000041'});
  }
  await vi.waitFor(()=>expect(dial).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/pendant\/s\/.+\/pc$/)));
  expect(dial).toHaveBeenCalledOnce();
  }finally{vi.useRealTimers();}
});
it.each(['confirmed','pending','expired'])('only reports a saved phone for the chip: %s',async mode=>{
  const {send,post,request}=await setup();
  read.mockResolvedValue({peers:[{kind:2,state:mode==='pending'?mode:'confirmed',lastUsedAt:mode==='expired'?0:Date.now()}]});
  send({subject:'a',summary:true});
  await vi.waitFor(()=>expect(post).toHaveBeenCalledWith({phones:mode==='confirmed'},undefined));
  expect(request).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledWith({partition:'pendant:a',side:'pc'});
  expect(load).not.toHaveBeenCalled();
});

it('never sends the expected digits and burns this offer on the third mismatch',async()=>{
  const {start,send,post}=await setup();
  start();
  await vi.waitFor(()=>expect(post).toHaveBeenLastCalledWith({phase:'digits',left:3},1));
  send({ticket:1,answer:true});
  send({ticket:1,digits:'41'});
  expect(post).toHaveBeenLastCalledWith({phase:'digits',left:3},1);
  for(const left of [2,1]){
    send({ticket:1,digits:'654321'});
    expect(post).toHaveBeenLastCalledWith({phase:'digits',left},1);
  }
  send({ticket:1,digits:'000042'});
  send({ticket:1,digits:'000041'});
  await vi.waitFor(()=>expect(post).toHaveBeenLastCalledWith({phase:'wrong'},1));
  expect(JSON.stringify(post.mock.calls)).not.toContain('000041');
});

it.each([['Mill','Mill'],[undefined,'Run']])('names the machine before the first watch report (%s)',async(machineName,expected)=>{
  const {send}=await setup();
  send({subject:'a',watch:true});
  send({ticket:1,start:true,machineName});
  await vi.waitFor(()=>expect(pair).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({pcName:expected})));
  send({ticket:1,cancel:true});
});

it('tells the dialog that another phone scanned the same code',async()=>{
  const {start,post}=await setup();
  const {scannedTwice}=await import('../src/cloud/pendantV2/pairSocket.ts');
  pair.mockRejectedValueOnce(scannedTwice);
  start();
  await vi.waitFor(()=>expect(post).toHaveBeenCalledWith({phase:'twice'},1));
});

it.each([
  ['https://run.synthetos.com',false],['http://staging.run.synthetos.com',false],
  ['https://staging.run.synthetos.com:8443',false],['https://staging.run.synthetos.com',true],
] as const)('takes the direct-page port only on secure staging: %s',async(origin,accepted)=>{
  await setup(false,origin);
  vi.stubGlobal('BroadcastChannel',undefined);
  const receive=globalThis.onmessage as (event:MessageEvent)=>void;
  const send=(kind:string,port:MessagePort)=>receive(new MessageEvent('message',{data:{kind},ports:[port]}));
  const machine=new MessageChannel(),page=new MessageChannel();
  try{
    send('pendant-port',machine.port1);
    expect(machine.port1.onmessage).toBeTypeOf('function');
    send('direct-page',page.port1);
    expect(typeof page.port1.onmessage==='function').toBe(accepted);
  }finally{
    for(const c of [machine,page]){c.port1.close();c.port2.close();}
  }
});
