import { describe, expect, it } from 'vitest';
import { expectFailure, expectPass, fresh, TIMEOUT } from './acceptanceSupport.ts';

/** The reviewer's computed Web Serial probe (Batch 15 #1), verbatim. */
const COMPUTED_SERIAL_PROBE =
  "const s = Reflect.get(navigator, ['ser', 'ial'].join(''));\n" + "void Reflect.apply(Reflect.get(s, ['get', 'Ports'].join('')), s, []);\n";

describe('P0-13: computed or reflective capability access fails every source gate', () => {
  it('the reviewer probe in the web app fails lint and pnpm deps', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write('apps/web/src/reviewProbe.ts', COMPUTED_SERIAL_PROBE);
    const lint = repo.lint();
    expectFailure(lint, 'run/no-capability-lookup');
    expect(lint.output).toContain('apps/web/src/reviewProbe.ts');
    const deps = repo.deps();
    expectFailure(deps, 'capability-lookup');
    expect(deps.output).toContain('apps/web/src/reviewProbe.ts');
  });

  it.each([
    ['a string-built navigator member', "export const s = navigator['ser' + 'ial'];\n"],
    ['a string-built global lookup of navigator', "export const n = (globalThis as Record<string, unknown>)['navi' + 'gator'];\n"],
    ['navigator aliased into a variable', 'const n = navigator;\nexport const k = Object.keys(n);\n'],
    ['the navigator name as a string', "export const n = Reflect.get(globalThis, 'navigator');\n"],
    ['a window alias passed as a value', 'const g = globalThis as unknown as Record<string, unknown>;\nexport const pick = (k: string): unknown => g[k];\n'],
    ['a defaultView reached from the document', "export const w = (k: string): unknown => (document.defaultView as unknown as Record<string, unknown>)[k];\n"],
    ['a locally declared navigator (ambient declarations do not shadow the global)', 'declare const navigator: Record<string, unknown>;\nexport const n = (k: string): unknown => navigator[k];\n'],
    ['Chrome clientInformation', "export const c = (k: string): unknown => (clientInformation as unknown as Record<string, unknown>)[k];\n"],
  ])('%s fails lint and pnpm deps', { timeout: TIMEOUT }, (_name, code) => {
    const repo = fresh();
    repo.write('packages/machine/src/reviewCapability.ts', code);
    expectFailure(repo.lint(), 'run/no-capability-lookup');
    expectFailure(repo.deps(), 'capability-lookup');
  });

  it('the static, reviewed forms the app uses still pass both gates', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write(
      'apps/web/src/reviewAllowed.ts',
      'export const lang = (): string => navigator.language;\n' +
        'export const origin = (): string => globalThis.location.origin;\n' +
        "export const hasTT = (): boolean => typeof window !== 'undefined' && 'trustedTypes' in globalThis;\n" +
        "export const tt = (): unknown => (globalThis as { trustedTypes?: unknown })['trustedTypes'];\n" +
        'export const local = (): number => { const top = 1; const parent = 2; return top + parent; };\n',
    );
    expectPass(repo.lint());
    expectPass(repo.deps());
  });
});
