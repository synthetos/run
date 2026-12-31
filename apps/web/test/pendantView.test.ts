import { expect, it } from 'vitest';
import { pendantView } from '../src/pendant/pendantView.ts';
import type { LiveView } from '../src/workspace/model.ts';

function view(overlays: string[] = [], units: string | null = 'mm', age = 0): LiveView {
  return {
    receivedAt: 100, now: 100 + age, staleSince: null,
    backup: { secret: 'hidden' },
    message: {
      lag: { redMs: 1000 },
      dro: { marker: { units, x: 1, y: 2, z: -1, ageMs: 10, lag: 'fresh' } },
      snapshot: {
        base: 'IDLE_UNHOMED', overlays, facts: ['private'],
        live: { machineClass: 'running', override: 125 },
        job: { phase: 'running', total: 4, executing: { n: 1, line: 23 }, name: 'private' },
      },
    },
  } as unknown as LiveView;
}


it('projects only state, work XYZ in mm and percent, with the held band', () => {
  expect(pendantView(view([], 'in'), 'held')).toEqual({
    kind: 'status', state: 'held', position: [25.4, 50.8, -25.4], progress: 25,
  });
  expect(pendantView(view([], null), null).position).toBeNull();
  expect(pendantView(view([], 'mm', 1000), null).position).toBeNull();
  expect(pendantView(view(), null, 1200).position).toBeNull();
});

it('marks unknown reports without inventing a position or progress', () => {
  expect(pendantView(view(['UNKNOWN']), null).state).toBe('unknown');
  const input = view();
  const message = input.message;
  if (!message) throw new Error();
  const missing = { ...message, snapshot: { ...message.snapshot, live: {}, job: null } };
  expect(pendantView({ ...input, message: missing } as LiveView, 'held')).toEqual({
    kind: 'status', state: 'unknown', progress: null, position: [1, 2, -1],
  });
  const dro = { ...message.dro, marker: { ...message.dro.marker, z: NaN } };
  expect(pendantView({ ...input, message: { ...message, dro } } as LiveView, null).position).toBeNull();
});

it('shows a cut-off job as unknown, like any position that is not verified', () => {
  const input = view(['UNKNOWN']);
  const message = input.message;
  if (!message) throw new Error();
  const cut = { ...message, snapshot: { ...message.snapshot, live: { ...message.snapshot.live, interruptedJob: true, spe: 1 } } };
  expect(pendantView({ ...input, message: cut } as LiveView, null)).toEqual(pendantView(input, null));
  expect(pendantView(input, null).state).toBe('unknown');
});

it.each(['STALE', 'LOST', 'FAULT'])('clears stale readings on %s', overlay => {
  expect(pendantView(view([overlay]), null)).toEqual({
    kind: 'status', state: 'stale', position: null, progress: null,
  });
});
