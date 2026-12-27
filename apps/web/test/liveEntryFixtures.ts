import type { Identity, IdentityProvider } from '../src/live/authGate.ts';

export const SHA = '0123456789abcdef0123456789abcdef01234567';
export const DAY1 = new Date(2026, 10, 1, 9, 0, 0);
export const DAY2 = new Date(2026, 10, 2, 0, 1, 0);
export const provider = (kind: Identity['provider'], id: () => Identity | null): IdentityProvider => ({ kind, current: () => Promise.resolve(id()) });
