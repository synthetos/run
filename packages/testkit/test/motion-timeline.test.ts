import { expect, it } from 'vitest';
import { Motion, zeroVec, type MotionHooks } from '../src/firmware/motion.ts';

it.each([false, true])('records exact motion hook times with early dwell release %s', release => {
  const events: string[] = [];
  const hooks: MotionHooks = {
    earliestStart: (_block, t) => t,
    onStart: (b, t) => events.push(`start ${b.line} @${t}`),
    onFree: (b, empty, t) => events.push(`free ${b.line} @${t} empty=${empty}`),
    onHoldReached: t => events.push(`hold @${t}`),
    inhibited: i => i === 1,
  };
  const motion = new Motion(3, hooks, release);
  motion.push({ kind: 'move', line: 10, feed: 600, path: { kind: 'line', from: zeroVec(), to: [3, 4, 0, 0, 0, 0], length: 5 } });
  motion.push({ kind: 'dwell', line: 11, ms: 100 });
  motion.push({ kind: 'command', line: 12, label: 'marker', run: () => events.push('command') });
  const trace = [0, 100, 150, 200, 300, 650, 750].map(t => {
    motion.advance(t);
    if (t === 100) expect(motion.startHold(t, 100)).toBe('decel');
    if (t === 300) motion.resume(t);
    return {
      t, line: motion.line(), free: motion.available(), held: motion.isHeld(), speed: motion.velocity(t),
      position: motion.position(t).slice(0, 2), motors: motion.motorPosition(t).slice(0, 2),
    };
  });
  expect({ events, trace }).toMatchSnapshot();
});
