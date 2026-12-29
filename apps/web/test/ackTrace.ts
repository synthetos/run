/** Real worker reducer inputs up to the two places where Run shows the alarm. */
import { snapshotOf } from '@synthetos/machine';
import { PHASE_2_RELEASE } from '@synthetos/safety';
import { EN_APPROVED } from '../../../packages/machine/test/jobHarness.ts';
import { Driver, EN_ANSWERS } from '../../../packages/machine/test/sessionDriver.ts';

export function softLimitTrace() {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.open();
  d.answer(EN_ANSWERS);
  d.line('{"er":{"fb":450.01,"st":220,"msg":"Soft limit - G0 X150.7692"}}');
  d.line('{"sr":{"stat":2}}');
  d.intent({ intent: 'ackFault' });
  d.answer(EN_ANSWERS);
  d.fire('verify');
  d.answer({ ...EN_ANSWERS, stat: '{"r":{"stat":2},"f":[3,0,10]}', sr: EN_ANSWERS.sr!.replace('"stat":1','"stat":2') });
  const question = snapshotOf(d.state);
  d.intent({ intent: 'positionVerify' });
  return { question, alarm: snapshotOf(d.state) };
}

/** Deferred G28.2 error, its pending stat reply, then hold verification on a stuck search. */
export function homeStopTrace(reply: 'short' | 'missing') {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.open();
  d.answer(EN_ANSWERS);
  d.intent({ intent: 'read', tokens: ['x'] });
  d.answer({ ...EN_ANSWERS, x: '{"r":{"x":{"am":1,"sn":0,"sx":1,"sv":500,"tn":0,"tm":100,"lb":2}},"f":[3,0,10]}' });
  d.intent({ intent: 'home', axes: ['x'] });
  d.written();
  d.line('{"r":{},"f":[3,0,10]}');
  d.intent({ intent: 'stopJob' });
  d.written();
  d.line('{"r":{},"msg":"Homing error - X axis","f":[3,240,11]}');
  const stat = '{"r":{"stat":5},"f":[3,0,10]}';
  d.line(stat);
  const short = { ...EN_ANSWERS, stat, qr: '{"r":{"qr":31},"f":[3,0,10]}' };
  d.answer(short);
  d.at += 3001;
  d.fire('motion');
  d.answer(EN_ANSWERS);
  const before = snapshotOf(d.state);
  d.intent({ intent: 'ackFault' });
  d.answer(short, token => token === 'qr' && reply === 'missing');
  if (reply === 'missing') {
    d.written();
    d.fire('answer');
  }
  const refused = snapshotOf(d.state);
  d.intent({ intent: 'ackFault' });
  d.answer(EN_ANSWERS);
  d.at += 250;
  d.fire('verify');
  d.answer(EN_ANSWERS);
  return { before, refused, recovered: snapshotOf(d.state) };
}
