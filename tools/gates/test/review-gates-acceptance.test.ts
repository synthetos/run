import { describe, expect, it } from 'vitest';
import { expectFailure, expectPass, fresh, TIMEOUT } from './acceptanceSupport.ts';

/**
 * P0 review fix pass on the source gates (findings P0-02 #1 and #2, P0-13,
 * P0-14). Each case copies the working tree, adds the reviewer's own
 * reproduction files (verbatim where the finding gave them) and runs the real
 * gate command with the real repository configuration: `pnpm lint` and
 * `pnpm deps` (dependency-cruiser followed by the source capability check,
 * tools/gates/src/source/cli.ts). The built-output side of the same
 * reproductions is in bundle-acceptance.test.ts.
 */
/** The reviewer's caller-selected dynamic import (Batch 15 #2), verbatim. */
const DYNAMIC_IMPORT_PROBE = 'export async function loadModule(path: string): Promise<unknown> {\n  return import(/* @vite-ignore */ path);\n}\n';

describe('P0-02 #1: the cloud client cannot reach the machine path transitively', () => {
  it('cloud -> a web-app helper -> machine fails dependency-cruiser (the reviewer files)', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write('apps/web/src/cloud/reviewLayer.ts', "export { VERSION } from '../helpers/reviewController.ts';\n");
    repo.write('apps/web/src/helpers/reviewController.ts', "export { VERSION } from '../../../../packages/machine/src/reviewLeaf.ts';\n");
    repo.write('packages/machine/src/reviewLeaf.ts', "export const VERSION = 'review';\n");
    const result = repo.deps();
    expectFailure(result, 'cloud-never-reaches-machine-path');
    expect(result.output).toContain('cloud-imports-only-contracts-and-provenance');
  });

  it('a longer chain, through cloud-internal modules and two helpers, still fails', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write('apps/web/src/cloud/client.ts', "export { LEAF } from './inner/session.ts';\n");
    repo.write('apps/web/src/cloud/inner/session.ts', "export { LEAF } from '../../loaders/jobLoader.ts';\n");
    repo.write('apps/web/src/loaders/jobLoader.ts', "export { LEAF } from '../shell/bridge.ts';\n");
    repo.write('apps/web/src/shell/bridge.ts', "export { VERSION as LEAF } from '../../../../packages/flasher/src/index.ts';\n");
    const result = repo.deps();
    expectFailure(result, 'cloud-never-reaches-machine-path');
    expect(result.output).toContain('apps/web/src/cloud/client.ts');
  });

  it('cloud reaching machine through a workspace link (@synthetos/machine) via a helper fails', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write('apps/web/src/cloud/client.ts', "export { L } from '../helpers/h.ts';\n");
    repo.write('apps/web/src/helpers/h.ts', "export { VERSION as L } from '@synthetos/machine';\n");
    expectFailure(repo.deps(), 'cloud-never-reaches-machine-path');
  });

  it('the provenance exception holds: cloud -> provenance -> safety -> protocol passes, as do cloud-internal modules', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append('packages/provenance/src/index.ts', "export { VERSION as SAFETY_VERSION } from '../../safety/src/index.ts';\n");
    repo.write(
      'apps/web/src/cloud/client.ts',
      "export { VERSION as A } from '../../../../packages/contracts/src/index.ts';\n" +
        "export { SAFETY_VERSION as B } from '../../../../packages/provenance/src/index.ts';\n" +
        "export { C } from './inner/c.ts';\n",
    );
    repo.write('apps/web/src/cloud/inner/c.ts', "export { VERSION as C } from '../../../../../packages/contracts/src/index.ts';\n");
    expectPass(repo.deps());
  });
});

describe('P0-02 #2: schema is in the no-network lint scope', () => {
  it('machine -> a schema helper that calls fetch fails lint (the reviewer files)', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write('packages/schema/src/reviewNetwork.ts', "export const load = (): Promise<Response> => fetch('/api/control');\n");
    repo.write('packages/machine/src/reviewNetwork.ts', "export { load } from '../../schema/src/reviewNetwork.ts';\n");
    const result = repo.lint();
    expectFailure(result, 'run/no-network-api');
    expect(result.output).toContain('packages/schema/src/reviewNetwork.ts');
  });
});

describe('P0-14: a non-static dynamic import fails every source gate', () => {
  it('the reviewer loader in machine fails lint and pnpm deps', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write('packages/machine/src/reviewImport.ts', DYNAMIC_IMPORT_PROBE);
    const lint = repo.lint();
    expectFailure(lint, 'run/no-dynamic-import');
    expect(lint.output).toContain('packages/machine/src/reviewImport.ts');
    const deps = repo.deps();
    expectFailure(deps, 'dynamic-import');
    expect(deps.output).toContain('packages/machine/src/reviewImport.ts');
  });

  it.each([
    ['a template with a substitution', 'export const load = (n: string): Promise<unknown> => import(`./${n}.ts`);\n'],
    ['a concatenation', "export const load = (n: string): Promise<unknown> => import('./' + n);\n"],
  ])('%s in the web app fails lint and pnpm deps', { timeout: TIMEOUT }, (_name, code) => {
    const repo = fresh();
    repo.write('apps/web/src/reviewImport.ts', code);
    expectFailure(repo.lint(), 'run/no-dynamic-import');
    expectFailure(repo.deps(), 'dynamic-import');
  });

  it('a static dynamic import passes, and its edge is checked by the layering rules', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write('packages/machine/src/reviewImport.ts', "export const load = (): Promise<unknown> => import('../../safety/src/index.ts');\n");
    expectPass(repo.lint());
    expectPass(repo.deps());
    repo.write('packages/safety/src/reviewImport.ts', "export const load = (): Promise<unknown> => import('../../machine/src/index.ts');\n");
    expectFailure(repo.deps(), 'layer-safety');
  });
});
