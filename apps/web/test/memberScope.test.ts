import { afterEach, expect, it, vi } from 'vitest';
import { bindMember, recordNamespace } from '../src/memberScope.ts';
import { readStored, writeStored } from '../src/workspace/storage.ts';

afterEach(() => { bindMember(null); vi.unstubAllGlobals(); });

it('partitions all workspace records including local projects, retaining account uploads and local use', () => {
  const disk = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: disk.get.bind(disk), setItem: disk.set.bind(disk) });
  const valid = (v: unknown): v is string => typeof v === 'string';
  writeStored('job', 'local');
  bindMember('alice');
  expect(readStored('job', valid)).toBeNull();
  writeStored('job', 'private');
  const a = recordNamespace();
  expect(a.key('account/alice/blob')).toBe('account/alice/blob');
  bindMember('bob');
  expect(readStored('job', valid)).toBeNull();
  expect([a.key('doc'), 'account/alice/blob', 'guest'].flatMap(recordNamespace().visible)).toEqual([]);
  bindMember(null);
  expect(readStored('job', valid)).toBe('local');
  expect([a.key('doc'), 'account/alice/blob', 'guest'].flatMap(recordNamespace().visible)).toEqual(['guest']);
});
