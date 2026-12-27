import { expect, it } from 'vitest';

type Manifest = {
  version: string;
  sideEffects: boolean;
  exports: { '.': string };
  dependencies?: Record<string, string>;
  [field: string]: unknown;
};

/** Register each package's smoke tests without importing its runtime into testkit. */
export function packageSmoke(pkg: Manifest, mod: { VERSION: string }, allowed: readonly string[] = []): void {
  it('exports VERSION equal to the package.json version', () => {
    expect(mod.VERSION).toBe(pkg.version);
    expect(mod.VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('is side-effect free and exposes its entry through the exports map', () => {
    expect(pkg.sideEffects).toBe(false);
    expect(pkg.exports['.']).toBe('./src/index.ts');
  });

  const title = allowed.length === 0
    ? 'declares no runtime npm dependencies (including optional, peer and bundled)'
    : 'declares no runtime npm dependencies: its only dependencies are workspace packages from the allowed set';
  it(title, () => {
    for (const field of ['optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies']) {
      expect(Object.keys((pkg[field] ?? {}) as object), field).toEqual([]);
    }
    const deps = pkg.dependencies ?? {};
    expect(Object.keys(deps).sort(), 'dependencies').toEqual(allowed);
    for (const spec of Object.values(deps)) expect(spec).toBe('workspace:*');
  });
}
