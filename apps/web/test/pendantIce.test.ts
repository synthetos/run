import {expect,it} from 'vitest';
import {localHost,localPair} from '../src/cloud/pendantV2/ice.ts';

it('allows private or link-local host addresses and mDNS local names only',()=>{
  for(const address of ['10.0.1.2','172.16.0.1','172.31.255.254','192.168.0.4','169.254.2.3',
    'fc00::1','Fd12:0:0:0:0:0:0:3','febf::abcd','fe80::1','a-b.local','dev.local.']){
    expect(localHost(address),address).toBe(true);
  }
  for(const address of ['10.2.3.999','010.1.1.1','172.15.1.2','172.32.0.1','127.0.0.1','192.0.2.1',
    'x.local.example','x.local/','::1','fec0::1','fe80:::1','fe80::a::3','2001:db8::1','::ffff:10.1.2.3']){
    expect(localHost(address),address).toBe(false);
  }
});
it('allows only a provisional remote prflx alongside local host pairs',()=>{
  const host={type:'host',address:'10.1.2.3'} as RTCIceCandidate;
  expect(localPair({local:host,remote:host})).toBe(true);
  const provisional={type:'prflx',address:'redacted-ip.invalid'} as RTCIceCandidate;
  expect(localPair({local:host,remote:provisional})).toBe(true);
  expect(localPair({local:provisional,remote:host})).toBe(false);
  for(const bad of [{type:'srflx',address:'10.1.2.3'},{type:'host',address:'2001::2'},{type:'relay',address:'x.local'}]){
    expect(localPair({local:host,remote:bad as RTCIceCandidate})).toBe(false);
    expect(localPair({local:bad as RTCIceCandidate,remote:host})).toBe(false);
  }
});
