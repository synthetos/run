import type { Harness } from './sessionHarness.ts';

/** Mirror the manual panel's position GET before exercising a new movement on an idle fixture. */
export async function refreshPosition(h: Harness): Promise<void> {
  const at = h.clock.now();
  const read = h.session.read(['mpo']);
  if (!read.allowed) throw new Error(read.reason);
  for (let i = 0; i < 500; i++) {
    await h.run(1);
    if ((h.session.snapshot.live.xyzAt ?? -1) >= at) return;
  }
  throw new Error('Missing machine position');
}

export async function requestWithPosition(h: Harness, request: Parameters<Harness['session']['request']>[0]) {
  await refreshPosition(h);
  return h.session.request(request);
}
