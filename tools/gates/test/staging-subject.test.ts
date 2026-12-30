import { mkdtempSync, readFileSync, rmSync, statSync, existsSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { prepareStaging, verifyStaging } from '../src/deploy/stagingSubject.ts';
import { releasesKeyDeployStep } from '../src/workflow/releasesKeyCredential.ts';
import { checkWorkflow } from '../src/workflow/policy.ts';
import { REPO_ROOT } from './scratch.ts';

const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'test-only'};
const subject='PENDANT_SUBJECT_KEY';
const row=(name:string)=>({name,type:'secret_text'});
const base=['RUN_STATE_KEY','RUN_RATE_KEY'].map(row);
const list=(result:unknown)=>({success:true,errors:[],result});
const reply=(result:unknown)=>async()=>Response.json(list(result));
const dirs:string[]=[];
function target(){
  const dir=mkdtempSync(join(tmpdir(),'run-subject-'));
  dirs.push(dir);
  return join(dir,'keys.json');
}
afterEach(()=>{for(const dir of dirs.splice(0)) rmSync(dir,{recursive:true,force:true});});

it('preserves the staging subject key and leaves the file absent without a releases token',async()=>{
  const file=target();
  const request=vi.fn(reply([...base,row(subject)]));
  await prepareStaging(file,env,request);
  expect(existsSync(file)).toBe(false);
  expect(request).toHaveBeenCalledWith(
    'https://api.cloudflare.com/client/v4/accounts/'+env.CLOUDFLARE_ACCOUNT_ID+'/workers/scripts/run-staging/secrets',
    expect.objectContaining({redirect:'error',method:'GET'}));
});

it('writes only missing staging material with the optional releases token in a private file',async()=>{
  const file=target();
  const token='fixture'.repeat(4);
  await prepareStaging(file,{...env,RUN_GITHUB_RELEASES_TOKEN:token},reply(base));
  const data=JSON.parse(readFileSync(file,'utf8')) as Record<string,string>;
  expect(Object.keys(data).sort()).toEqual(['GITHUB_RELEASES_TOKEN',subject]);
  expect(data['GITHUB_RELEASES_TOKEN']===token).toBe(true);
  expect(/^[A-Za-z0-9_-]{43}$/.test(data[subject]!)).toBe(true);
  expect(Buffer.from(data[subject]!,'base64url').length).toBe(32);
  expect(statSync(file).mode & 0o777).toBe(0o600);
});

it('reads names regardless of notices, additional fields and binding types',async()=>{
  const file=target();
  const result=[...base,{name:'other-key',type:'secret_key'},{name:subject,extra:true}];
  const request=async()=>Response.json({
    ...list(result),messages:[{message:'notice'}],extra:{ok:true},
    result_info:{page:1,total_pages:1,count:4,total_count:4,per_page:50},
  });
  await prepareStaging(file,env,request);
  expect(existsSync(file)).toBe(false);
  await verifyStaging(env,request);
  await verifyStaging(env,async()=>Response.json({success:true,result}));
});

it('fails closed on unreadable, ambiguous or incomplete lists with a fixed error',async()=>{
  const file=target();
  const bad=[
    async()=>{throw Error('untrusted detail');},async()=>new Response('bad'),
    async()=>Response.json(list(base),{status:403}),async()=>Response.json(list(base),{status:206}),
    async()=>Response.json({...list(base),success:false}),
    async()=>Response.json({...list(base),errors:['untrusted detail']}),
    ...[{total_count:3},{total_pages:2},{page:2},{count:1},{has_more:true},
      {cursor:'more'},{cursors:{after:'more'}},{next_page:2}].map(result_info=>
      async()=>Response.json({...list(base),result_info})),
    async()=>Response.json({...list(base),has_more:true}),
    async()=>Response.json(list(base),{headers:{link:'next'}}),
    ...[null,[],base.slice(1),base.slice(0,1),[...base,null],[...base,{}],[...base,row(' ')],
      [...base,...base],[...base,{name:42}]].map(reply),
  ];
  for(const request of bad){
    await expect(prepareStaging(file,env,request)).rejects.toThrow(/^Cannot verify staging secret names$/);
    expect(existsSync(file)).toBe(false);
  }
});

it('cannot reuse a stale file and a repeat deployment omits the generated key',async()=>{
  const file=target();
  await prepareStaging(file,env,reply(base));
  expect(existsSync(file)).toBe(true);
  const existing=reply([...base,row(subject)]);
  await expect(prepareStaging(file,env,existing)).rejects.toThrow();
  unlinkSync(file);
  await verifyStaging(env,existing);
  await expect(verifyStaging(env,reply(base))).rejects.toThrow();
  await prepareStaging(file,env,existing);
  expect(existsSync(file)).toBe(false);
});

it('pins staging creation, cleanup and verification and excludes production',()=>{
  const ci=readFileSync(join(REPO_ROOT,'.github/workflows/ci.yml'),'utf8');
  const staging=releasesKeyDeployStep('staging').join('\n');
  expect(staging).toContain(' --staging');
  expect(staging).toContain('trap ');
  expect(staging).toContain(' --verify-staging');
  expect(releasesKeyDeployStep('production').join('\n')).not.toContain('--staging');
  expect(checkWorkflow('ci.yml',ci)).toEqual([]);
  for(const flag of [' --staging',' --verify-staging']){
    expect(checkWorkflow('ci.yml',ci.replace(flag,'')).length).toBeGreaterThan(0);
  }
});
