import { describe, expect, it } from 'vitest';
import { expectFailure, fresh, TIMEOUT } from './acceptanceSupport.ts';

/** A clean licence report: what `pnpm licenses list --json [--prod]` returns for allowed trees. */
const CLEAN_PROD = { MIT: [{ name: 'preact', versions: ['11.0.1'] }] };
const CLEAN_ALL = {
  MIT: [
    { name: 'preact', versions: ['11.0.1'] },
    { name: 'vitest', versions: ['5.0.3'] },
  ],
  'MPL-2.0': [{ name: 'lightningcss', versions: ['1.33.0'] }],
};

describe('clean tree', () => {
  it('passes lint, dependency-cruiser and the licence gate', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    const lint = repo.lint();
    expect(lint.status, lint.output).toBe(0);
    const deps = repo.deps();
    expect(deps.status, deps.output).toBe(0);
    expect(deps.output).toContain('no dependency violations found');
    const licence = repo.licence(CLEAN_PROD, CLEAN_ALL);
    expect(licence.status, licence.output).toBe(0);
  });
});

describe('the six ROADMAP P0-02 acceptance violations', () => {
  it('an npm import in safety fails dependency-cruiser', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append('packages/safety/src/index.ts', "import fc from 'fast-check';\nexport const _fc = fc;\n");
    expectFailure(repo.deps(), 'safety-path-no-npm');
  });

  it('fetch in machine fails lint', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append('packages/machine/src/index.ts', "export const load = (): Promise<Response> => fetch('/api/x');\n");
    expectFailure(repo.lint(), 'run/no-network-api');
  });

  it('innerHTML in a component fails lint', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write(
      'apps/web/src/shell/Banner.tsx',
      [
        "import type { VNode } from 'preact';",
        'export function Banner(props: { html: string }): VNode {',
        '  return <div ref={(el) => { if (el) el.innerHTML = props.html; }} />;',
        '}',
        '',
      ].join('\n'),
    );
    expectFailure(repo.lint(), 'run/no-html-sink');
  });

  it('dangerouslySetInnerHTML in a component fails lint', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write(
      'apps/web/src/shell/Banner.tsx',
      [
        "import type { VNode } from 'preact';",
        'export function Banner(props: { html: string }): VNode {',
        '  return <div dangerouslySetInnerHTML={{ __html: props.html }} />;',
        '}',
        '',
      ].join('\n'),
    );
    expectFailure(repo.lint(), 'run/no-html-sink');
  });

  it('a GPL dependency fails the licence gate', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    const gpl = { name: 'copyleft-widget', versions: ['1.0.0'] };
    const result = repo.licence({ ...CLEAN_PROD, 'GPL-3.0-only': [gpl] }, { ...CLEAN_ALL, 'GPL-3.0-only': [gpl] });
    expect(result.status, result.output).toBe(1);
    expect(result.output).toContain('copyleft-widget@1.0.0');
  });

  it('a GPL dev dependency also fails the licence gate', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    const gpl = { name: 'copyleft-tool', versions: ['2.0.0'] };
    const result = repo.licence(CLEAN_PROD, { ...CLEAN_ALL, 'AGPL-3.0-or-later': [gpl] });
    expect(result.status, result.output).toBe(1);
    expect(result.output).toContain('never allowed');
  });

  it('navigator.serial in machine fails lint', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append(
      'packages/machine/src/index.ts',
      'declare const navigator: { serial: { getPorts(): Promise<unknown[]> } };\nexport const ports = () => navigator.serial.getPorts();\n',
    );
    expectFailure(repo.lint(), 'run/no-web-serial');
  });

  it('an import of testkit from an entry fails dependency-cruiser', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append(
      'apps/web/src/entries/workspace.ts',
      "import { TESTKIT_MARKER } from '../../../../packages/testkit/src/index.ts';\nexport const _m = TESTKIT_MARKER;\n",
    );
    expectFailure(repo.deps(), 'entries-never-reach-testkit');
  });
});

describe('package layering (RUN_PLAN §5.3, P0 review)', () => {
  it('protocol importing machine fails dependency-cruiser (and is a cycle)', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append('packages/protocol/src/index.ts', "export { VERSION as M } from '../../machine/src/index.ts';\n");
    const result = repo.deps();
    expectFailure(result, 'layer-protocol');
    expect(result.output).toContain('no-circular');
  });

  it('protocol importing safety fails dependency-cruiser', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append('packages/protocol/src/index.ts', "export { VERSION as S } from '../../safety/src/index.ts';\n");
    expectFailure(repo.deps(), 'layer-protocol');
  });

  it('safety importing machine fails dependency-cruiser', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append('packages/safety/src/index.ts', "export { VERSION as M } from '../../machine/src/index.ts';\n");
    expectFailure(repo.deps(), 'layer-safety');
  });

  it('the test kit importing machine or safety fails dependency-cruiser', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append('packages/testkit/src/index.ts', "export { VERSION as M } from '../../machine/src/index.ts';\n");
    repo.append('packages/testkit/src/marker.ts', "export { VERSION as S } from '../../safety/src/index.ts';\n");
    const result = repo.deps();
    expectFailure(result, 'layer-testkit');
    expect(result.output).toContain('packages/machine/src/index.ts');
    expect(result.output).toContain('packages/safety/src/index.ts');
  });

  it('flasher importing machine, and schema importing machine, fail dependency-cruiser', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append('packages/flasher/src/index.ts', "export { VERSION as M } from '../../machine/src/index.ts';\n");
    repo.append('packages/schema/src/index.ts', "export { VERSION as M2 } from '../../machine/src/index.ts';\n");
    const result = repo.deps();
    expectFailure(result, 'layer-flasher');
    expect(result.output).toContain('layer-schema');
  });

  it('a cycle inside one package fails dependency-cruiser', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write('packages/gcode/src/a.ts', "import { B } from './b.ts';\nexport const A = B;\n");
    repo.write('packages/gcode/src/b.ts', "import { A } from './a.ts';\nexport const B = 1;\nexport const C = A;\n");
    repo.append('packages/gcode/src/index.ts', "export { A } from './a.ts';\n");
    expectFailure(repo.deps(), 'no-circular');
  });

  it('the allowed edges pass: machine to protocol, safety, schema and the flasher entry', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append(
      'packages/machine/src/index.ts',
      "export { VERSION as S } from '../../safety/src/index.ts';\nexport { VERSION as SC } from '../../schema/src/index.ts';\n",
    );
    const result = repo.deps();
    expect(result.status, result.output).toBe(0);
  });
});

describe('the machining assistant packages: pure, no network, no machine (MACHINING_ASSISTANT §9)', () => {
  it('advisor importing machine fails dependency-cruiser', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append('packages/advisor/src/index.ts', "export { VERSION as M } from '../../machine/src/index.ts';\n");
    const result = repo.deps();
    expectFailure(result, 'layer-advisor');
    expect(result.output).toContain('assistant-never-reaches-machine-path');
  });

  it('library importing advisor fails dependency-cruiser: advisor may import library, never the reverse', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append('packages/library/src/index.ts', "export { VERSION as A } from '../../advisor/src/index.ts';\n");
    const result = repo.deps();
    expectFailure(result, 'layer-library');
    expect(result.output).toContain('no-circular');
  });

  it('library importing contracts, or advisor importing the cloud client, fails dependency-cruiser', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write('apps/web/src/cloud/client.ts', 'export const CLOUD = 1;\n');
    repo.append('packages/library/src/index.ts', "export { VERSION as C } from '../../contracts/src/index.ts';\n");
    repo.append('packages/advisor/src/index.ts', "export { CLOUD } from '../../../apps/web/src/cloud/client.ts';\n");
    const result = repo.deps();
    expectFailure(result, 'layer-library');
    expect(result.output).toContain('assistant-never-reaches-machine-path: packages/library/src/index.ts → packages/contracts/src/index.ts');
    expect(result.output).toContain('safety-path-no-apps-or-workers: packages/advisor/src/index.ts → apps/web/src/cloud/client.ts');
    expect(result.output).toContain('machine-path-never-reaches-live-gates');
  });

  it("advisor importing the schema entry (which reaches protocol) fails; schema's JSON Schema validator is the one allowed edge", { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append('packages/advisor/src/index.ts', "export { VERSION as SC } from '../../schema/src/index.ts';\n");
    const result = repo.deps();
    expectFailure(result, 'layer-advisor');
    expect(result.output).toContain('assistant-never-reaches-machine-path');
    expect(result.output).toContain('packages/protocol/');
  });

  it('an npm package or a Node built-in in library or advisor fails dependency-cruiser', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append('packages/library/src/index.ts', "import fc from 'fast-check';\nexport const _fc = fc;\n");
    repo.append('packages/advisor/src/index.ts', "export { readFileSync } from 'node:fs';\n");
    const result = repo.deps();
    expectFailure(result, 'assistant-no-npm');
    expect(result.output).toContain('assistant-no-node-core');
  });

  it('a network identifier in library or advisor fails lint (P0-02 #2 scope)', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    const packages = ['library', 'advisor'];
    for (const name of packages) {
      repo.append(`packages/${name}/src/index.ts`, "export const ws = (): unknown => new WebSocket('wss://x');\n");
    }
    const result = repo.lint();
    expectFailure(result, 'run/no-network-api');
    for (const name of packages) expect(result.output).toContain(`packages/${name}/src/index.ts`);
  });

  it('Math.random or Date.now in advisor fails lint: it is deterministic', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append('packages/advisor/src/index.ts', 'export const jitter = (): number => Math.random() + Date.now();\n');
    const result = repo.lint();
    expectFailure(result, 'no-restricted-properties');
    expect(result.output).toContain('Date.now is banned in library and advisor');
  });
});
