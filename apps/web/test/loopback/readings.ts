import { droView } from '../../../../packages/machine/src/dro.ts';
import type { MachineSession } from '@synthetos/machine';

// This job is G21. Use the same work marker as Run and the observed programmed feed.
export function readings(h:{session:MachineSession;clock:{now():number}}) {
  const snapshot=h.session.snapshot;
  const {marker,units}=droView(snapshot,h.clock.now());
  const feed=snapshot.live.feed;
  const value={x:0,y:0,z:0,trust:0,posAge:0,feed:0,valid:256};
  if (marker?.units==='mm' && marker.lag!=='red') {
    value.valid|=1;
    value.x=Math.round(marker.x*1000);
    value.y=Math.round(marker.y*1000);
    value.z=Math.round(marker.z*1000);
    value.trust=marker.lag==='amber'?1:0;
    value.posAge=Math.min(65535,Math.ceil(marker.ageMs));
  }
  if (snapshot.job?.phase==='running' && !h.session.state.job?.stopping &&
      units==='mm' && typeof feed==='number' && Number.isFinite(feed) && feed>=0) {
    value.valid|=2;
    value.feed=Math.round(feed*1000);
  }
  return value;
}
