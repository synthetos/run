/**
 * The source capability check that `pnpm deps` runs after dependency-cruiser
 * (P0 review fix pass, P0-13 and P0-14). It is a separate implementation from
 * the ESLint rules, so it gets the same fixtures. The real-gate runs are in
 * review-gates-acceptance.test.ts.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanSource } from '../src/source/scan.ts';
import { REPO_ROOT } from './scratch.ts';

const rules = (code: string, path = 'packages/machine/src/x.ts'): string[] => scanSource(path, code).map((f) => f.rule);

describe('pnpm deps runs the source check', () => {
  it('after dependency-cruiser, in the package.json script CI calls', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts['deps']).toBe('depcruise packages apps workers tools --config .dependency-cruiser.cjs && node tools/gates/src/source/cli.ts');
  });
});

describe('capability-lookup', () => {
  it('fails on the reviewer probe, verbatim', () => {
    const found = scanSource('apps/web/src/reviewProbe.ts', "const s = Reflect.get(navigator, ['ser', 'ial'].join(''));\nvoid Reflect.apply(Reflect.get(s, ['get', 'Ports'].join('')), s, []);\n");
    expect(found.map((f) => f.rule)).toEqual(['capability-lookup', 'capability-lookup', 'capability-lookup', 'capability-lookup']);
    expect(found.map((f) => f.line)).toEqual([1, 1, 2, 2]);
  });

  it.each([
    ["navigator['ser' + 'ial']"],
    ['navigator[key]'],
    ['navigator?.[key]'],
    ['navigator.serialize'],
    ['const n = navigator;'],
    ['use(navigator);'],
    ['const o = { navigator };'],
    ['Object.keys(navigator)'],
    ["'serial' in navigator"],
    ['globalThis.navigator'],
    ["globalThis['navigator'][k]"],
    ["(globalThis as any)['navi' + 'gator']"],
    ['window[name]'],
    ['self?.[name]'],
    ['const g = globalThis;'],
    ['const { location } = window;'],
    ['top[k]'],
    ['parent.frames[k]'],
    ['document.defaultView'],
    ['frame.contentWindow[k]'],
    ["Reflect.get(globalThis, 'navigator')"],
    ["const n = 'navigator';"],
    ['const n = `navigator`;'],
    ['const { navigator: n } = globalThis;'],
    ['clientInformation[k]'],
    ['declare const navigator: any; const v = navigator[k];'],
    ['declare const top: any; const v = top[k];'],
    ['const R = Reflect;'],
    ['const s = (navigator as unknown as Record<string, unknown>)[k];'],
  ])('fails: %s', (code) => {
    expect(rules(code), code).toContain('capability-lookup');
  });

  it.each([
    ['navigator.language'],
    ['globalThis.navigator.userAgent'],
    ['self.navigator.onLine'],
    ["typeof navigator !== 'undefined'"],
    ['globalThis.location.origin'],
    ["(globalThis as { trustedTypes?: unknown })['trustedTypes']"],
    ['globalThis[`trustedTypes`]'],
    ["'trustedTypes' in globalThis"],
    ["globalThis.addEventListener('message', () => {});"],
    ["(globalThis as unknown as WorkerScope).addEventListener('message', () => {});"],
    ["typeof window === 'undefined'"],
    ['function f(top: number, parent: number) { return [top, parent][0]; }'],
    ['const { a } = obj; const b = rect.top; const c = o.parent;'],
    ['type W = typeof window; interface N { navigator: Navigator }'],
    ['let x: Window["navigator"];'],
    ["const label = 'the host window.'; const n = 'navigation';"],
    ["import { x } from './navigator-free.ts';"],
  ])('passes: %s', (code) => {
    expect(rules(code), code).toEqual([]);
  });

  it('admits navigator.serial only when the caller names it (the CLI does so for the Web Serial transport alone, P1-00)', () => {
    const read = 'export const serial = navigator.serial;';
    expect(scanSource('packages/machine/src/webSerialTransport.ts', read, { capabilities: true, navigatorProperties: ['serial'] })).toEqual([]);
    expect(scanSource('packages/machine/src/x.ts', read).map((f) => f.rule)).toEqual(['capability-lookup']);
    // The option admits the static read only.
    for (const code of ["const s = navigator['ser' + 'ial'];", 'const n = navigator;', "const s = Reflect.get(navigator, 'serial');", 'const u = navigator.usb;']) {
      expect(scanSource('packages/machine/src/webSerialTransport.ts', code, { capabilities: true, navigatorProperties: ['serial'] }).map((f) => f.rule), code).toContain('capability-lookup');
    }
  });

  it('is not applied to the dev-only test kit when the caller says so', () => {
    expect(scanSource('packages/testkit/src/x.ts', 'Object.defineProperty(globalThis, k, {});', { capabilities: false })).toEqual([]);
    expect(scanSource('packages/testkit/src/x.ts', 'Object.defineProperty(globalThis, k, {});').map((f) => f.rule)).toEqual(['capability-lookup']);
  });
});

describe('dynamic-import', () => {
  it('fails on the reviewer loader, verbatim', () => {
    const found = scanSource('packages/machine/src/reviewImport.ts', 'export async function loadModule(path: string): Promise<unknown> {\n  return import(/* @vite-ignore */ path);\n}\n');
    expect(found.map((f) => [f.rule, f.line])).toEqual([['dynamic-import', 2]]);
  });

  it.each([['import(`./${n}.ts`)'], ["import('./' + n)"], ['import()']])('fails: %s', (code) => {
    expect(rules(code)).toEqual(['dynamic-import']);
  });

  it('applies to the test kit too', () => {
    expect(scanSource('packages/testkit/src/x.ts', 'import(p);', { capabilities: false }).map((f) => f.rule)).toEqual(['dynamic-import']);
  });

  it('passes literal specifiers, import attributes, type-only imports and import.meta', () => {
    expect(rules("import('./a.ts'); import(`./b.ts`); import('./c.json', { with: { type: 'json' } }); type T = typeof import('./d.ts'); const u = import.meta.url;")).toEqual([]);
  });
});

describe('source visitor bindings and diagnostic order', () => {
  const file = 'apps/web/src/view.tsx';

  it.each([
    'const { top } = source; void top[key];',
    'const [ , [parent] ] = source; void parent[key];',
    'function opener() {} void opener[key];',
    'const make = class frames { get() { return frames[key]; } };',
    'try {} catch (global) { use(global); }',
    'import * as top from "./geometry"; use(top);',
    'import parent, { item as opener } from "./geometry"; use(parent, opener);',
    'class A { navigator = 0; window = 1; Reflect = 2 }',
    'class A { navigator() {} get window() { return 0; } set Reflect(x) {} }',
    'const data = { navigator: 0, Reflect: 1 }; void data.Reflect;',
    'const view = <div>{navigator.userAgent}</div>;',
    'export { language } from "navigator";',
  ])('accepts names and local bindings in %s', code => {
    expect(scanSource(file, code)).toEqual([]);
  });

  it.each([
    { code: 'const o = { navigator, parent };', messages: [
      'navigator used as a value: navigator',
      "window alias 'parent' used as a value: parent",
    ] },
    { code: "const { 'navigator': n, defaultView: view } = source;", messages: [
      "navigator pulled out by destructuring: 'navigator'",
      "window alias 'defaultView' pulled out by destructuring: defaultView",
    ] },
    { code: 'void (document.defaultView!)[key];', messages: [
      "window alias 'defaultView' with a computed key or used as a value: (document.defaultView!)[key]",
    ] },
    { code: 'const label = "navigator";', messages: ['the navigator name as a string: "navigator"'] },
    { code: 'void top[key];', messages: ["window alias 'top' with a computed key or used as a value: top[key]"] },
  ])('reports each source span once in $code', ({ code, messages }) => {
    expect(scanSource(file, 'declare const top: unknown;\n' + code))
      .toEqual(messages.map(message => ({ file, line: 2, rule: 'capability-lookup', message })));
  });

  it.each([false, true])('visits imports before the argument with capabilities=%s', capabilities => {
    const loader = { file, line: 2, rule: 'dynamic-import', message: 'import() with a computed specifier: import(window[key])' };
    const access = { file, line: 2, rule: 'capability-lookup', message: "window alias 'window' with a computed key or used as a value: window[key]" };
    expect(scanSource(file, '\nvoid import(window[key]);', { capabilities })).toEqual(capabilities ? [loader, access] : [loader]);
  });
});
