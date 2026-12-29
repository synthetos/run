import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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

it('requires review for any new persistence path or document-owned workspace signal', () => {
  const root = fileURLToPath(new URL('../src/', import.meta.url));
  const storage: string[] = [];
  const signals: string[] = [];
  for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' }).sort()) {
    if (!/\.tsx?$/.test(file)) continue;
    const src = readFileSync(root + file, 'utf8');
    for (const match of src.matchAll(/\b(localStorage|sessionStorage|indexedDB)\b/g)) storage.push(file + ' ' + match[1]);
    if (!file.startsWith('workspace/')) continue;
    for (const match of src.matchAll(/^(?:export )?(?:const|let) (\w+).*?= (?:signal|stored)\b/gm)) signals.push(file + ' ' + match[1]);
  }
  expect({ storage, signals }).toMatchSnapshot();
});
