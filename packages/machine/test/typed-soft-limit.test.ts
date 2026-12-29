import { expect, it } from 'vitest';
import { typedLimit } from './typedLimitHarness.ts';

it('450.07 refuses a piece of G0 X160 after G28.3 and retains the typed reason through acknowledgement', async () => {
  const h = await typedLimit();
  const { session } = h;
  const reason = 'The board refused part of this move because it exceeded a soft limit.';
  expect(session.snapshot.fault).toMatchObject({ cause: 'exceptionReport', detail: reason });
  expect(session.snapshot.notices.typed).toMatchObject({ kind: 'refused', line: 'G0 X160', text: reason });
  expect(session.snapshot.notices.motion?.text).not.toContain('status 220');
  expect(session.ackFault().allowed).toBe(true);
  await h.run(3000);
  expect(session.snapshot.base).toBe('CONNECTED_UNKNOWN');
  expect(session.snapshot.notices.limitHit).toBe(reason);
  expect(session.request({ intent: 'positionVerify' }).allowed).toBe(true);
  expect(session.snapshot.base).toBe('ALARM');
  expect(session.snapshot.notices.limitHit).toBe(reason);
  expect(session.request({ intent: 'clearAlarm' }).allowed).toBe(true);
  await h.run(800);
  expect(session.snapshot.notices.limitHit).toBeUndefined();
  expect(session.snapshot.notices.motion?.text).not.toContain('status 220');
});
