import type { SessionSnapshot } from '@synthetos/machine';
import type { FlashServiceDeps } from './flashTypes.ts';

export const modeKeys = ['xsn','xsx','ysn','ysx','zsn','zsx','asn','asx'];
export const axes = ['x','y','z','a'];
type ReadDeps = Pick<FlashServiceDeps, 'session' | 'clock'>;
export type Exceptions = Readonly<Record<string, 'pending' | 'verified'>>;

export function checkedModes(s: SessionSnapshot): Record<string, number> | null {
  const modes: Record<string, number> = {};
  for (const key of modeKeys) {
    const group = s.values[key.charAt(0)];
    const value = group?.status === 0 ? group.value : null;
    const mode = value && typeof value === 'object' ? (value as Record<string, unknown>)[key.slice(1)] : undefined;
    if (typeof mode !== 'number' || !Number.isInteger(mode) || mode < 0 || mode > 4) return null;
    modes[key] = mode;
  }
  return modes;
}

// Wait only for this link's new GET answers. Never hold the worker's
// request loop while awaiting them: Stop and Pause remain independent.
export function refresh(deps: ReadDeps, keys: string[]): Promise<boolean> {
  const { session, clock } = deps;
  const initial = session.snapshot;
  const start = clock.now();
  return new Promise(resolve => {
    const timer = clock.setTimeout(() => finish(false), 2500);
    const unsubscribe = session.subscribe(s => {
      if (s.epoch !== initial.epoch || s.identity?.id !== initial.identity?.id || s.base === 'NOT_CONNECTED') return finish(false);
      if (keys.some(k => !s.values[k] || s.values[k] === initial.values[k] || s.values[k]!.at < start)) return;
      finish(keys.every(k => s.values[k]?.status === 0));
    });
    function finish(ok: boolean): void {
      unsubscribe();
      clock.clearTimeout(timer);
      resolve(ok);
    }
    if (!session.read(keys).allowed) finish(false);
  });
}

export function openNow(s: SessionSnapshot, key: string, now: number): boolean {
  const mode = s.values[key];
  const group = s.values['in'];
  if (mode?.status !== 0 || mode.value !== 1 || group?.status !== 0 || !group.value || typeof group.value !== 'object') return false;
  const input = modeKeys.indexOf(key) + 1;
  return input > 0 && mode.at <= group.at && group.at <= now && now - mode.at <= 500 &&
    (group.value as Record<string, unknown>)[String(input)] === 0;
}

// Recovery after a tab closed between the write and its read-back. Keep
// the original backup and count only H82 transitions proven on this read.
export function verifiedExceptions(saved: Exceptions | undefined, s: SessionSnapshot, backup: Readonly<Record<string, unknown>>): Exceptions {
  if (!saved || !Object.keys(saved).length) return {};
  const modes = checkedModes(s);
  if (!modes) throw Error('Incomplete switch read');
  const verified: Record<string, 'verified'> = {};
  for (const [key, stage] of Object.entries(saved)) {
    if (!modeKeys.includes(key) || backup[key] !== 1 || (stage !== 'pending' && stage !== 'verified')) throw Error('Invalid switch exception');
    if (modes[key] === 0) verified[key] = 'verified';
  }
  return verified;
}
