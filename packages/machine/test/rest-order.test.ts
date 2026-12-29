import { it, expect, vi } from 'vitest';
import { jobHarness, writes } from './jobHarness.ts';

it('retires the rest witness before the transport sees a spindle start', async () => {
  const h = await jobHarness();
  const calls: string[] = [];
  h.session.beforeActuation = () => { calls.push('retired'); };
  const port = h.transports[0]!;
  const send = port.writeLine.bind(port);
  vi.spyOn(port, 'writeLine').mockImplementation(bytes => {
    if (new TextDecoder().decode(bytes).includes('M3')) calls.push('write');
    return send(bytes);
  });
  h.session.request({ intent: 'spindleOn', output: 'spindle', direction: 'cw', rpm: 800 });
  await h.run(500);
  expect(writes(h).join(' ')).toContain('M3 S800');
  expect(calls).toEqual(['retired', 'write']);
});
