import { describe, expect, it } from 'vitest';
import { expectFailure, fresh, TIMEOUT } from './acceptanceSupport.ts';
import { writeLintStub } from './lintStub.ts';
import { WEB_SERIAL_CHOOSER_IMPORTER } from '../src/shared/webSerialNames.ts';

describe('ROADMAP P0-12 rules', () => {
  it('machine source importing the bootloader capability mint fails dependency-cruiser', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append('packages/machine/src/index.ts', "export { mintBootloaderCapability } from '@synthetos/flasher/bootloader-capability';\n");
    expectFailure(repo.deps(), 'bootloader-capability-mint-is-flasher-only');
  });

  it('web app source importing the mint by relative path fails dependency-cruiser', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.append(
      'apps/web/src/workspace/AppShell.ts',
      "export { mintBootloaderCapability } from '../../../../packages/flasher/src/bootloaderCapability.ts';\n",
    );
    expectFailure(repo.deps(), 'bootloader-capability-mint-is-flasher-only');
  });

});

/** A minimal stand-in for the P1-01 transport: one static read of navigator.serial. */
const TRANSPORT_STANDIN =
  'declare const navigator: { serial: { getPorts(): Promise<unknown[]>; requestPort(): Promise<unknown> } };\n' +
  'export const ports = () => navigator.serial.getPorts();\nexport const request = () => navigator.serial.requestPort();\n';

describe('P1-00: Web Serial is allowed in packages/machine/src/webSerialTransport.ts and nowhere else', () => {
  it('the transport may read navigator.serial: lint and the source check pass', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    writeLintStub(repo, 'packages/machine/src/webSerialTransport.ts', TRANSPORT_STANDIN);
    const lint = repo.lint();
    expect(lint.status, lint.output).toBe(0);
    const deps = repo.deps();
    expect(deps.status, deps.output).toBe(0);
  });

  it.each([
    ['another machine module', 'packages/machine/src/webSerial.ts'],
    ['a file of the same name in the web app', 'apps/web/src/webSerialTransport.ts'],
    ['a file of the same name in another package', 'packages/protocol/src/webSerialTransport.ts'],
    ["the transport's own test", 'packages/machine/test/webSerialTransport.test.ts'],
  ])('the same code in %s fails lint', { timeout: TIMEOUT }, (_name, path) => {
    const repo = fresh();
    repo.write(path, TRANSPORT_STANDIN);
    expectFailure(repo.lint(), 'run/no-web-serial');
  });

  it('a computed lookup in the transport itself still fails lint and the source check', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    writeLintStub(repo, 'packages/machine/src/webSerialTransport.ts', "export const s = (navigator as unknown as Record<string, unknown>)['ser' + 'ial'];\n");
    expectFailure(repo.lint(), 'run/no-capability-lookup');
    expectFailure(repo.deps(), 'capability-lookup');
  });

  it('navigator aliased in the transport still fails lint and the source check', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    writeLintStub(repo, 'packages/machine/src/webSerialTransport.ts', 'const nav = navigator;\nexport const s = nav.language;\n');
    expectFailure(repo.lint(), 'run/no-capability-lookup');
    expectFailure(repo.deps(), 'capability-lookup');
  });

  it('navigator.serial elsewhere fails the source check even if lint were bypassed', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write('packages/machine/src/webSerial.ts', 'export const s = navigator.serial;\n');
    expectFailure(repo.deps(), 'capability-lookup');
  });

  it('only the transport seam and machine tests may import the transport (dependency-cruiser)', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    writeLintStub(repo, 'packages/machine/src/webSerialTransport.ts', TRANSPORT_STANDIN);
    repo.append('packages/machine/src/index.ts', "export { ports } from './webSerialTransport.ts';\n");
    expectFailure(repo.deps(), 'web-serial-transport-importers');
  });

  it('the main thread importing the transport fails dependency-cruiser', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    writeLintStub(repo, 'packages/machine/src/webSerialTransport.ts', TRANSPORT_STANDIN);
    repo.append('apps/web/src/workspace/AppShell.ts', "export { ports } from '../../../../packages/machine/src/webSerialTransport.ts';\n");
    expectFailure(repo.deps(), 'web-serial-transport-importers');
  });

  it('the transport seam may import it', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    writeLintStub(repo, 'packages/machine/src/webSerialTransport.ts', TRANSPORT_STANDIN);
    repo.append('apps/web/src/machine-worker/transport.ts', "export { ports } from '../../../../packages/machine/src/webSerialTransport.ts';\n");
    const deps = repo.deps();
    expect(deps.status, deps.output).toBe(0);
  });
});

describe("OD-3: the window's port chooser is the second and last Web Serial module, with exactly one main-thread importer", () => {
  const CHOOSER = 'packages/machine/src/webSerialChooser.ts';
  const IMPORTER = WEB_SERIAL_CHOOSER_IMPORTER;
  const IMPORT_LINE = "export { request } from '../../../../packages/machine/src/webSerialChooser.ts';\n";

  it('the chooser may read navigator.serial: lint and the source check pass', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write(CHOOSER, TRANSPORT_STANDIN);
    const lint = repo.lint();
    expect(lint.status, lint.output).toBe(0);
    const deps = repo.deps();
    expect(deps.status, deps.output).toBe(0);
  });

  it('a computed lookup in the chooser still fails lint and the source check', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write(CHOOSER, "export const s = (navigator as unknown as Record<string, unknown>)['ser' + 'ial'];\n");
    expectFailure(repo.lint(), 'run/no-capability-lookup');
    expectFailure(repo.deps(), 'capability-lookup');
  });

  it('the chooser code in the importer itself fails lint and the source check', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write(IMPORTER, TRANSPORT_STANDIN);
    expectFailure(repo.lint(), 'run/no-web-serial');
    expectFailure(repo.deps(), 'capability-lookup');
  });

  it('the named main-thread importer may import the chooser', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    repo.write(CHOOSER, TRANSPORT_STANDIN);
    repo.write(IMPORTER, IMPORT_LINE);
    const deps = repo.deps();
    expect(deps.status, deps.output).toBe(0);
  });

  it.each([
    ['another main-thread module', 'apps/web/src/live/mount2.ts'],
    ['the machine worker seam', 'apps/web/src/machine-worker/transport2.ts'],
    ['a sibling machine module', 'packages/machine/src/chooserUser.ts'],
  ])('%s importing the chooser fails dependency-cruiser', { timeout: TIMEOUT }, (_name, path) => {
    const repo = fresh();
    repo.write(CHOOSER, TRANSPORT_STANDIN);
    const depth = path.split('/').length - 1;
    repo.write(path, `export { request } from '${'../'.repeat(depth)}packages/machine/src/webSerialChooser.ts';\n`);
    expectFailure(repo.deps(), 'web-serial-chooser-importers');
  });

  it('the importer may not import the transport, and the chooser imports types only', { timeout: TIMEOUT }, () => {
    const repo = fresh();
    writeLintStub(repo, 'packages/machine/src/webSerialTransport.ts', TRANSPORT_STANDIN);
    repo.write(IMPORTER, "export { ports } from '../../../../packages/machine/src/webSerialTransport.ts';\n");
    expectFailure(repo.deps(), 'web-serial-transport-importers');
    const other = fresh();
    other.write(CHOOSER, `${TRANSPORT_STANDIN}export { RPC_VERSION } from '../../protocol/src/index.ts';\n`);
    expectFailure(other.deps(), 'web-serial-chooser-type-imports-only');
  });
});
