import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { releasesSecrets } from './releasesKey.ts';

const subject='PENDANT_SUBJECT_KEY';
const failure='Cannot verify staging secret names';
type Env=Readonly<Record<string,string|undefined>>;
type RequestNames=(url:string,init:RequestInit)=>Promise<Response>;

function singlePage(info:unknown,size:number) {
  if (!info || typeof info!=='object' || Array.isArray(info)) return false;
  const page=info as Record<string,unknown>;
  for (const key of ['page','total_pages']) {
    if (key in page && page[key]!==1) return false;
  }
  for (const key of ['count','total_count']) {
    if (key in page && page[key]!==size) return false;
  }
  return !hasContinuation(page);
}

function hasContinuation(page:Record<string,unknown>) {
  const cursors=page['cursors'] as Record<string,unknown>|undefined;
  return ['has_more','next_page','next','cursor'].some(key=>Boolean(page[key])) ||
    Boolean(cursors?.['after'] || cursors?.['before']);
}

function completeList(body:unknown) {
  if (!body || typeof body!=='object') return false;
  const data=body as Record<string,unknown>;
  if (data['success']!==true || !Array.isArray(data['result'])) return false;
  if ('errors' in data && (!Array.isArray(data['errors']) || data['errors'].length)) return false;
  const size=data['result'].length;
  return singlePage(data,size) && (!('result_info' in data) || singlePage(data['result_info'],size));
}

function names(body:unknown) {
  if (!completeList(body)) throw new Error(failure);
  const found=new Set<string>();
  for (const item of (body as {result:unknown[]}).result) {
    const name=(item as {name?:unknown}|null)?.name;
    if (typeof name!=='string' || !name.trim() || found.has(name)) throw new Error(failure);
    found.add(name);
  }
  // Staging already has account sign-in. An empty or partial reply must
  // never authorize replacing a key that existing pairings depend on.
  if (!found.has('RUN_STATE_KEY') || !found.has('RUN_RATE_KEY')) throw new Error(failure);
  return found;
}

async function present(env:Env,request:RequestNames) {
  const id=env['CLOUDFLARE_ACCOUNT_ID'];
  const token=env['CLOUDFLARE_API_TOKEN'];
  if (!id || !/^[a-f0-9]{32}$/.test(id) || !token) throw new Error(failure);
  try {
    const url='https://api.cloudflare.com/client/v4/accounts/'+id+'/workers/scripts/run-staging/secrets';
    const response=await request(url,{
      headers:{Authorization:'Bearer '+token,'Cache-Control':'no-store'},method:'GET',redirect:'error',
      signal:AbortSignal.timeout(15000),
    });
    if (response.status!==200 || response.headers.has('link') || response.headers.has('content-range')) {
      throw new Error(failure);
    }
    return names(await response.json()).has(subject);
  } catch {
    // Do not propagate remote bodies, headers, or transport error details.
    throw new Error(failure);
  }
}

export async function prepareStaging(file:string,env:Env,request:RequestNames=fetch) {
  if (existsSync(file)) throw new Error('Unexpected staging secrets file');
  const release=releasesSecrets(env['RUN_GITHUB_RELEASES_TOKEN']);
  const payload:Record<string,string>=release ? JSON.parse(release) as Record<string,string> : {};
  if (!await present(env,request)) payload[subject]=randomBytes(32).toString('base64url');
  if (Object.keys(payload).length) {
    writeFileSync(file,JSON.stringify(payload)+'\n',{mode:0o600,flag:'wx'});
  }
}

export async function verifyStaging(env:Env,request:RequestNames=fetch) {
  if (!await present(env,request)) throw new Error('Staging subject key missing after deploy');
}
