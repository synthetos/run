// Local workerd fixture only. Synthetic account, real v2 rooms and ledger.
import { joinHashOf, roomFor } from '../src/pendantProtocol.ts';
import { LOCAL_PROTOCOL, PENDANT_PROTOCOL, offeredToken, parsePendantPath } from '../src/pendantProtocolV2.ts';
import { forwardLocalPhone, type PendantNamespace } from '../src/pendantRoute.ts';
export { PendantRoom } from '../src/pendantRoom.ts';

function localUpgrade(request:Request,url:URL,phone:boolean) {
  // adb reverse preserves the phone's original Host header.
  const usb = phone && url.origin === 'http://127.0.0.1:39726';
  const origin=request.headers.get('origin');
  return (usb || url.origin === 'http://127.0.0.1:39727') && !url.search &&
    request.method === 'GET' && (origin===null || (!phone && origin==='http://127.0.0.1:39729')) &&
    request.headers.get('upgrade')?.toLowerCase() === 'websocket';
}

export default {
  async fetch(request:Request, env:{PENDANT_ROOMS:PendantNamespace}) {
    const url = new URL(request.url);
    const local = url.pathname.startsWith('/api/pendant/local/');
    const target = parsePendantPath(local ? url.pathname.replace('/local/', '/') : url.pathname);
    const token = offeredToken(request.headers.get('sec-websocket-protocol'), local ? LOCAL_PROTOCOL : PENDANT_PROTOCOL);
    const deny = () => new Response(null,{status:403});
    if (!target || !token || !localUpgrade(request,url,target.side==='phone')) return deny();
    if(local && target.side==='phone') return forwardLocalPhone(request,env.PENDANT_ROOMS,target);
    const hash = target.side === 'phone' ? await joinHashOf(token) : token;
    if (!hash || await roomFor(hash) !== target.room) return deny();
    const rooms = env.PENDANT_ROOMS;
    const room = local ? 'local:' + target.room : target.room;
    const headers = new Headers({upgrade:'websocket','x-room':room,'x-pendant-token':hash});
    if (!local || target.side === 'pc') headers.set('x-account','local');
    const kind=target.kind==='pair'?'p':'s';
    return rooms.get(rooms.idFromName('v2:'+kind+':'+room))
      .fetch(new Request(new URL('/'+kind+'/'+target.side,url),{headers}));
  },
};
