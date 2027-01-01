import { holdExpired } from './holdDeadline.ts';
import type { SessionRuntime, WriteCheck } from './sessionRuntime.ts';
import type { Response } from '@synthetos/protocol';
import type { SettingWriteState } from './types.ts';

// H82. Only the eight physical EN inputs, never the global switch polarity.
export function inputForMode(key: string): number | undefined {
  if (!/^[xyza]s[nx]$/.test(key)) return undefined;
  return 'xyza'.indexOf(key.charAt(0)) * 2 + (key.endsWith('n') ? 1 : 2);
}

export function switchGateValue(w: SettingWriteState, token: string, r: Response): unknown {
  const value = r.r[token];
  if (!w.switchGate) return value;
  if (token === w.key) return value === 1 ? 1 : undefined;
  if (token !== 'in') return value;
  const input = inputForMode(w.key);
  if (!input || !value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return (value as Record<string, unknown>)[String(input)] === 0 ? 0 : undefined;
}

// A queued line can wait behind XOFF after the worker polled the mode.
export function expiredSwitchGate(w: SettingWriteState | null, now: number): boolean {
  return w?.switchGate !== undefined && (w.switchGate.modeAt === undefined || now < w.switchGate.modeAt || now - w.switchGate.modeAt > 500);
}

export function checkQueuedLine(runtime: SessionRuntime, args: Parameters<SessionRuntime['checkLine']>, now: number): WriteCheck {
  const [current, emitted, , item] = args;
  const jog = current.motion?.jog;
  if (item.motion === 'jog' && jog?.remainingMm === null && holdExpired(current, jog, now)) {
    return { kind: 'denied', reason: 'Jog stopped: the button was let go, or the page lost touch with it.' };
  }
  if (item.setting && emitted.settingWrite?.switchGate && (expiredSwitchGate(emitted.settingWrite, now)
    || current.settingWrite?.id !== emitted.settingWrite.id || current.identity?.id !== emitted.identity?.id)) {
    return { kind: 'denied', reason: 'Switch check expired.' };
  }
  return runtime.checkLine(...args);
}
