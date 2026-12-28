import { expect, it } from 'vitest';
import { harness } from './sessionHarness.ts';
import { PORT, shown } from './simTransport.ts';

it.each(['en', '440'] as const)('retains the %s transcript through release and keeps the log bounded', async model => {
  const { session, run, transports } = harness(model, { session: { logLimit: 3 } });
  const states: string[] = [];
  const stop = session.subscribe(snapshot => states.push(snapshot.base));
  expect(session.exportTranscript()).toEqual({ ok: false, reason: 'no port has been opened in this session' });
  const connecting = session.connect(PORT);
  await run(2000);
  expect(await connecting).toMatchObject({ ok: true });
  expect(states.slice(0, 2)).toEqual(['PORT_REQUEST', 'OPENING']);
  expect(shown(transports[0]!.writes[0]!)).toContain('sr');
  const log = session.log();
  expect(log).toHaveLength(3);
  expect(log.every(entry => Object.isFrozen(entry))).toBe(true);
  expect(session.log()).not.toBe(log);
  const before = session.exportTranscript();
  expect(before.ok).toBe(true);
  stop();
  const count = states.length;
  await session.disconnect();
  await session.portReleased();
  expect(session.exportTranscript()).toEqual(before);
  expect(states).toHaveLength(count);
  expect(transports).toHaveLength(1);
});
