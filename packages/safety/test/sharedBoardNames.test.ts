import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it.each(['../src/sanitize/', '../../gcode/src/'])('keeps board names out of shared code in %s', path => {
  const root = fileURLToPath(new URL(path, import.meta.url));
  for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.ts')) continue;
    // Firmware source citations in comments stay with the code they explain.
    const code = readFileSync(join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    expect(code.match(/tinyg|g2core|\bneo\b/i)?.[0], file).toBeUndefined();
  }
});
