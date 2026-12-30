import {invalidReportSeen} from '../src/pendant/reportHealth.ts';
import {signal} from '@preact/signals';
import {expect,it,vi} from 'vitest';
import {watchFeed,type Feed} from '../src/pendant/watchFeed.ts';

const read=vi.hoisted(()=>vi.fn());
vi.mock('../src/pendant/report.ts',()=>({reportSource:()=>read}));

it('limits mark reads and discards a late answer after the next capture',async()=>{
  vi.useFakeTimers();
  const worker=Object.assign(new EventTarget(),{postMessage:vi.fn()});
  let finish!:(value:unknown)=>void;
  read.mockReturnValueOnce(new Promise(done=>{finish=done;})).mockResolvedValue('new');
  const feed={view:signal({}),machine:signal({name:null}),locks:signal({own:[]})} as unknown as Feed;
  const detach=watchFeed(feed,id=>id)(worker as unknown as Worker);
  const mark=(n:number)=>worker.dispatchEvent(new MessageEvent('message',{data:{mark:n}}));
  try{
    expect(invalidReportSeen()).toBe(false);
    worker.dispatchEvent(new MessageEvent('message',{data:{invalidWatchReport:true}}));
    expect(invalidReportSeen()).toBe(true);
    mark(1);
    vi.advanceTimersByTime(99);
    mark(2);
    expect(read).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1);
    mark(3);
    await vi.advanceTimersByTimeAsync(0);
    finish('old');
    await vi.advanceTimersByTimeAsync(0);
    expect(worker.postMessage.mock.calls).toEqual([[{mark:3,sample:'new'}]]);
  }finally{detach();vi.useRealTimers();}
});
