import fc from 'fast-check';
import { expect, it } from 'vitest';
import { scanSource } from '../src/source/scan.ts';
import { outcome } from '../../../test-fixtures/a16f520d/outcome.ts';
import * as baseline from '../../../test-fixtures/a16f520d/scan.ts';

const name = fc.constantFrom('navigator', 'clientInformation', 'window', 'globalThis', 'top', 'parent',
  'global', 'self', 'frames', 'opener', 'defaultView', 'contentWindow', 'Reflect', 'ordinary');
const access = fc.constantFrom('', '.serial', '.language', '?.locks', '["onLine"]', '[key]', '[`serial`]',
  '.navigator.serial', '["defaultView"][key]', '.clientInformation', '.get(window, key)');
const expression = fc.tuple(name, access).map(([id, suffix]) => id + suffix);

const reference = fc.tuple(expression, fc.constantFrom(
  'use(@);', 'typeof (@);', '"name" in @;', '(@ as any)!;', 'const copy = @;',
  'import(@);', 'type T = typeof @;', '<Widget data={@}/>;', 'export default @;',
)).map(([value, form]) => form.replace('@', value));
const binding = fc.tuple(name, fc.constantFrom(
  'const @ = obj;', 'let { x: @ } = obj;', 'const { @: alias } = obj;', 'const { @ } = obj;',
  'function f(@) { return @; }', 'class @ {}', 'function @() {}', 'try {} catch (@) {}',
  'import { x as @ } from "pkg";', 'import @ from "pkg";', 'import type { @ } from "pkg";',
  'import * as @ from "pkg";', 'declare const @: unknown;', 'interface I { @: string }',
  'const obj = { @ };', 'const obj = { @: 1 };', 'const obj = { "@": 1 };', 'import("@");',
)).map(([id, form]) => form.replaceAll('@', id));

// Reuse a name across statements so that shadowing and traversal order matter.
const shadow = name.map(id => `use(${id});\nconst [${id}] = items;\n${id}[key];`);
const program = fc.array(fc.oneof(reference, binding, shadow, fc.string({ maxLength: 30 })), {
  minLength: 1, maxLength: 9,
}).map(lines => lines.join('\n'));
const options = fc.constantFrom(undefined, { capabilities: false }, { capabilities: true, navigatorProperties: ['serial'] });

it('matches the a16f520d scanner including finding text, line order and duplicate suppression', () => {
  expect(baseline.scanSource).not.toBe(scanSource);
  fc.assert(fc.property(fc.constantFrom('input.ts', 'input.tsx', 'input.js'), program, options, (file, text, opts) => {
    const expected = outcome(() => baseline.scanSource(file, text, opts));
    expect(outcome(() => scanSource(file, text, opts))).toStrictEqual(expected);
  }), { seed: 0x16f520d, numRuns: 1000 });
});
