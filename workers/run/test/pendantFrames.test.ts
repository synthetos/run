/** The per-socket frame rate ceiling (red-team review of 1a, F3): a steady heartbeat fits, a flood ends the room. */
import { describe, expect, it } from 'vitest';
import { CLOSE } from '../src/pendantProtocol.ts';
import { FRAME_BURST, FRAMES_PER_SECOND } from '../src/pendantLimits.ts';
import { bytes } from './pendantHarness.ts';
import { paired, T0 } from './pendantRoomSetup.ts';

describe('frame rate', () => {
  it(`is ${FRAMES_PER_SECOND} frames a second per socket with a burst of ${FRAME_BURST}`, () => {
    expect([FRAMES_PER_SECOND, FRAME_BURST]).toEqual([50, 100]);
  });

  it('a 100 ms heartbeat plus 30 console lines a second, both ways, for a minute, all relayed', async () => {
    const s = await paired();
    let sent = 0;
    for (let ms = 0; ms < 60_000; ms += 25) {
      s.clock.now = T0 + ms;
      await s.room.webSocketMessage(s.phone, bytes(8));
      await s.room.webSocketMessage(s.pc, bytes(64));
      sent += 1;
    }
    expect(s.pc.closed).toBeNull();
    expect(s.pc.frames()).toHaveLength(sent);
    expect(s.phone.frames()).toHaveLength(sent);
  });

  it('a burst up to the limit passes; one frame more ends the room on both sides', async () => {
    const s = await paired();
    for (let i = 0; i < FRAME_BURST; i += 1) await s.room.webSocketMessage(s.phone, bytes(4));
    expect(s.phone.closed).toBeNull();
    expect(s.pc.frames()).toHaveLength(FRAME_BURST);
    await s.room.webSocketMessage(s.phone, bytes(4));
    expect(s.pc.frames()).toHaveLength(FRAME_BURST);
    expect(s.pc.closed?.code).toBe(CLOSE.tooFast);
    expect(s.phone.closed?.code).toBe(CLOSE.tooFast);
  });

  it('a sustained rate over the ceiling ends the room once the burst is spent', async () => {
    const s = await paired();
    let ms = 0;
    while (s.phone.closed === null && ms < 60_000) {
      s.clock.now = T0 + ms;
      await s.room.webSocketMessage(s.phone, bytes(4));
      ms += 10;
    }
    expect(s.phone.closed?.code).toBe(CLOSE.tooFast);
    // 100 a second against 50 refilled: the 100-frame burst lasts about 2 s.
    expect(ms).toBeGreaterThan(1_500);
    expect(ms).toBeLessThan(2_500);
  });

  it('each socket has its own allowance', async () => {
    const s = await paired();
    for (let i = 0; i < FRAME_BURST; i += 1) await s.room.webSocketMessage(s.phone, bytes(4));
    await s.room.webSocketMessage(s.pc, bytes(4));
    expect(s.phone.frames()).toHaveLength(1);
    expect(s.pc.closed).toBeNull();
  });
});
