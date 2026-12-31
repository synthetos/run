import { startBlocks } from '../spindleGuard.ts';
import { canClearHomeAlarm } from '../homeAlarm.ts';
import { BOARD_NOT_STOPPED, RESET_AFTER_INTERRUPTED_HOME, type Decision } from '@synthetos/safety';
import {
  CLEAR_LINE,
  spindleLine
} from '../motionLines.ts';
import type { SessionIntent } from '../types.ts';
import { type MotionTx } from './contract.ts';
import { clearUnsent, queueLine, requestPoll } from './effects.ts';
import { ALLOWED, MOTION_LIMITS } from './limits.ts';
import { deny } from './model.ts';

export function onSpindleOn(t: MotionTx, request: Extract<SessionIntent, { readonly intent: 'spindleOn' }>): Decision {
  // As setWorkZero: idle only, so nothing else is moving.
  if (request.output === 'spindle') {
    const { direction, rpm } = request;
    if ((direction !== 'cw' && direction !== 'ccw') || typeof rpm !== 'number' || !Number.isFinite(rpm) || rpm < 1 || rpm > MOTION_LIMITS.maxRpm) {
      return deny(`Spindle speed must be 1 to ${MOTION_LIMITS.maxRpm}.`, 'Choose another speed.');
    }
    const reason = startBlocks(t.s)[direction];
    if (reason) return deny(reason, '');
    clearUnsent(t);
    queueLine(t, spindleLine(direction, rpm), 'spindleOn', { directionBefore: t.s.live.manualDirection ?? null });
    t.set({ live: { ...t.s.live, manualDirection: direction } });
    return ALLOWED;
  }
  if (request.output !== 'mist' && request.output !== 'flood') return deny('Unknown output.', 'Choose spindle, mist or flood.');
  clearUnsent(t);
  queueLine(t, request.output === 'mist' ? 'M7' : 'M8', 'spindleOn');
  return ALLOWED;
}

export function onClearAlarm(t: MotionTx): Decision {
  // ALARM (the only state the matrix allows this in) is reached only in a motion-capable session.
  if (t.s.overlays.includes('UNKNOWN')) {
    if (!canClearHomeAlarm(t.s, 'clearable')) return deny(BOARD_NOT_STOPPED, RESET_AFTER_INTERRUPTED_HOME);
    t.set({ live: { ...t.s.live, homeAlarm: 'clearing' } });
  }
  queueLine(t, CLEAR_LINE, 'clearAlarm');
  if (t.s.live.homeAlarm === 'clearing') return ALLOWED;
  requestPoll(t);
  t.set({ queue: [...t.s.queue, { token: 'home', purpose: 'poll' }] });
  return ALLOWED;
}
