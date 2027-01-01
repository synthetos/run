import { qr } from '../qr/matrix.ts';
import { digest, type Bytes } from '../cloud/pendantV2/crypto.ts';

const token=(bytes:Bytes)=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const ascii=(value:string)=>new TextEncoder().encode(value);

// Only the matrix leaves the pairing worker. The caller owns and clears the PSK.
export async function pairCode(origin:string,secret:Bytes) {
  if(secret.length!==32) throw new RangeError();
  const algo={name:'HMAC',hash:'SHA-256'};
  const key=await crypto.subtle.importKey('raw',secret,algo,false,['sign']);
  const proof=new Uint8Array(await crypto.subtle.sign(algo,key,ascii('run-pendant v2 join')));
  const hash=await digest(proof);
  proof.fill(0);
  const room=await digest(new Uint8Array([...ascii('run-pendant room'),...hash]));
  const matrix=qr(origin+'/p/#L2.'+token(secret));
  return {room:token(room.slice(0,16)),hash:token(hash),matrix};
}
