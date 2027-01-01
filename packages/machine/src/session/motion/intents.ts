import { type Decision } from '@synthetos/safety';
import type { SessionIntent } from '../types.ts';
import { type MotionTx } from './contract.ts';
import { freshPosition } from '../manualPosition.ts';
import { deny, precondition } from './model.ts';
import { onHome, onPositionVerify, onSetMachinePosition } from './homing.ts';
import { onJog } from './jog.ts';
import { onClearAlarm, onSpindleOn } from './outputs.ts';
import { onResume } from './stops.ts';
import { onGoToZero, onSelectCoordSystem, onSetWorkZero, onTempOffset } from './zero.ts';

function requiresPosition(request: SessionIntent): boolean {
  return request.intent === 'goToZero' || (request.intent === 'jog' && !('renew' in request) && request.distanceMm !== null);
}

/**
 * A Phase 2 motion intent the matrix has already allowed. Returns the decision; on success the lines
 * are queued. `jog` with `renew` only refreshes a hold jog's keep-alive.
 */
export function onMotionIntent(t: MotionTx, request: SessionIntent, at: number): Decision {
  const s = t.s;
  if (requiresPosition(request)) {
    const pre = precondition(s);
    if (pre !== undefined) return pre;
    if (!freshPosition(s)) return deny('No status from the machine.', 'Wait for it to answer.');
  }
  switch (request.intent) {
    case 'jog': {
      return onJog(t, request, at, s);
    }
    case 'goToZero': {
      return onGoToZero(t, request, s);
    }
    case 'setWorkZero': {
      return onSetWorkZero(t, request, s);
    }
    case 'home': {
      return onHome(t, request, s);
    }
    case 'setMachinePosition': {
      return onSetMachinePosition(t, request, s);
    }
    case 'tempOffset': {
      return onTempOffset(t, request, s);
    }
    case 'selectCoordSystem': {
      return onSelectCoordSystem(t, request, s);
    }
    case 'spindleOn': {
      return onSpindleOn(t, request);
    }
    case 'clearAlarm': {
      return onClearAlarm(t);
    }
    case 'resume': {
      return onResume(t, at, s);
    }
    default: {
      return onPositionVerify(t, s, request.intent === 'positionVerify' && request.forRestore === true);
    }
  }
}
