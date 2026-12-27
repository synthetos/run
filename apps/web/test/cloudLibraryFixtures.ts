import type { CloudRecord } from '@synthetos/contracts';
import { vi } from 'vitest';
import { type RecordsClient } from '../src/cloud/recordsClient.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { type StorageLike } from '../src/workspace/storage.ts';

export const tool = { ...SEED_TOOLS[0]!.tool, id: 'mine.one', name: 'My tool' };
export const rec = (content = tool, rev = 1): CloudRecord => ({ id: content.id, kind: 'tool', rev, archivedAt: null, content, sha256: 'a'.repeat(64) });

export function memory(): StorageLike { const values = new Map<string, string>(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } }; }
export const client = (): RecordsClient => ({ list: vi.fn(async () => []), put: vi.fn(async (_k, _id, parent, content) => rec(content as typeof tool, (parent ?? 0) + 1)), archive: vi.fn(async () => ({ ...rec(), archivedAt: 1 })) });

export const settle = async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); };
