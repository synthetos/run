import type { JsonObject } from '@synthetos/protocol';

export function reportedMotion({ stat, vel, hold }: JsonObject): boolean {
  return (typeof stat === 'number' && Number.isInteger(stat) && stat >= 5 && stat <= 10) ||
    (typeof vel === 'number' && vel !== 0) || (typeof hold === 'number' && hold !== 0);
}
