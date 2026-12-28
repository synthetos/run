import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { REPO_ROOT } from './scratch.ts';

it('compares and verifies in changed, missing, extra order and distinguishes errors from differences', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'compare-'));
  const run = (...args: string[]) => {
    const script = join(REPO_ROOT, 'tools/gates/src/repro/cli.ts');
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
    return [status, stdout, stderr];
  };
  try {
    mkdirSync(join(cwd, 'a'));
    mkdirSync(join(cwd, 'b'));
    expect(run('manifest', 'a', 'hashes')).toEqual([2, '', 'reproducible build: could not run: a is empty\n']);
    expect(run('compare', 'a', 'b', 'extra')).toEqual([2, '', 'usage: repro/cli.ts verify <dir> <manifest-file> | compare <distA> <distB> | manifest <dist> <out-file>\n']);
    for (const name of ['a/x', 'a/y', 'b/x', 'b/z']) writeFileSync(join(cwd, name), name);
    expect(run('manifest', 'a', 'hashes')).toEqual([0, expect.stringMatching(/^manifest: 2 files, tree sha256 [a-f0-9]{64}\n$/), '']);
    expect(run('compare', 'a', 'a')).toEqual([0, expect.stringContaining('2 files identical'), '']);
    expect(run('verify', 'a', 'hashes')).toEqual([0, expect.stringContaining('2 files match the manifest'), '']);
    expect(run('compare', 'a', 'b')).toEqual([1, '', 'reproducible build: the two builds differ\n  changed       x\n  only in first y\n  only in second z\n']);
    expect(run('verify', 'b', 'hashes')).toEqual([1, '', 'artifact: b does not match hashes\n  changed     x\n  missing     y\n  unexpected  z\n']);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
