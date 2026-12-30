/**
 * The phone pendant relay's staging wiring in workers/run/wrangler.jsonc (design study slice 1a; owner decision
 * 2026-12-28, option a): the PENDANT_ROOMS Durable Object binding, its SQLite class migration and the PENDANT switch,
 * on staging only. Production declares none of them, and the check refuses any of them there.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXPECTED_PENDANT_DURABLE_OBJECTS, EXPECTED_PENDANT_MIGRATIONS } from '../src/deploy/pendantConfig.ts';
import { ACCOUNT_ID_PLACEHOLDER, checkWorkerConfig, deployConfig, parseJsonc } from '../src/deploy/wranglerConfig.ts';
import { REPO_ROOT } from './scratch.ts';

const TEXT = readFileSync(join(REPO_ROOT, 'workers/run/wrangler.jsonc'), 'utf8').replace(/"account_id": "[^"]*"/, `"account_id": "${ACCOUNT_ID_PLACEHOLDER}"`);
type Scope = Record<string, unknown>;
type Config = Scope & { env: { staging: Scope } };
const load = (): Config => parseJsonc(TEXT) as Config;
const findings = (c: unknown): string[] => checkWorkerConfig(c, { requireRealAccount: false }).map((f) => `${f.where}: ${f.message}`);

describe('the committed configuration', () => {
  it('binds the pendant rooms, migrates their SQLite class and turns the switch on for staging only', () => {
    const c = load();
    expect(c.env.staging['durable_objects']).toEqual({ bindings: [{ name: 'PENDANT_ROOMS', class_name: 'PendantRoom' }] });
    expect(c.env.staging['migrations']).toEqual([{ tag: 'pendant-v1', new_sqlite_classes: ['PendantRoom'] }]);
    expect((c.env.staging['vars'] as Scope)['PENDANT']).toBe('v2');
    expect(EXPECTED_PENDANT_DURABLE_OBJECTS).toEqual(c.env.staging['durable_objects']);
    expect(EXPECTED_PENDANT_MIGRATIONS).toEqual(c.env.staging['migrations']);
  });

  it('declares nothing of it for production (migrations would otherwise be inherited)', () => {
    const c = load();
    for (const key of ['durable_objects', 'migrations', 'exports']) expect(c).not.toHaveProperty(key);
    expect(c['vars']).not.toHaveProperty('PENDANT');
  });

  it('passes the check', () => {
    expect(findings(load())).toEqual([]);
  });
});

describe('the check refuses', () => {
  const cases: [string, (c: Config) => void, RegExp][] = [
    ['a production Durable Object binding', (c) => (c['durable_objects'] = EXPECTED_PENDANT_DURABLE_OBJECTS), /^durable_objects: /],
    ['a production migration', (c) => (c['migrations'] = EXPECTED_PENDANT_MIGRATIONS), /^migrations: /],
    ['production exports', (c) => (c['exports'] = { PendantRoom: { type: 'durable-object', storage: 'sqlite' } }), /^exports: /],
    ['the switch in production, even off', (c) => ((c['vars'] as Scope)['PENDANT'] = 'off'), /^vars: /],
    ['v2 in production', (c) => ((c['vars'] as Scope)['PENDANT'] = 'v2'), /^vars: /],
    ['the retired browser relay', (c) => ((c.env.staging['vars'] as Scope)['PENDANT'] = 'on'), /^env\.staging\.vars: /],
    ['an unknown staging switch', (c) => ((c.env.staging['vars'] as Scope)['PENDANT'] = 'true'), /^env\.staging\.vars: /],
    ['staging exports (the legacy migrations flow is used; the two cannot mix)', (c) => (c.env.staging['exports'] = {}), /^env\.staging\.exports: /],
    ['a staging binding to another class', (c) => (c.env.staging['durable_objects'] = { bindings: [{ name: 'PENDANT_ROOMS', class_name: 'Other' }] }), /^env\.staging: durable_objects/],
    ['a staging binding to another Worker\'s class', (c) => (c.env.staging['durable_objects'] = { bindings: [{ name: 'PENDANT_ROOMS', class_name: 'PendantRoom', script_name: 'accounts' }] }), /^env\.staging: durable_objects/],
    ['a second staging binding', (c) => (c.env.staging['durable_objects'] = { bindings: [...EXPECTED_PENDANT_DURABLE_OBJECTS.bindings, { name: 'X', class_name: 'PendantRoom' }] }), /^env\.staging: durable_objects/],
    ['a key-value class migration', (c) => (c.env.staging['migrations'] = [{ tag: 'pendant-v1', new_classes: ['PendantRoom'] }]), /^env\.staging: migrations/],
    ['a deleted or renamed class (another lifecycle change)', (c) => (c.env.staging['migrations'] = [...EXPECTED_PENDANT_MIGRATIONS, { tag: 'pendant-v2', deleted_classes: ['PendantRoom'] }]), /^env\.staging: migrations/],
    ['the binding without its migration', (c) => delete c.env.staging['migrations'], /^env\.staging: migrations/],
    ['the migration without its binding', (c) => delete c.env.staging['durable_objects'], /^env\.staging: durable_objects/],
  ];
  it.each(cases)('%s', (_label, mutate, where) => {
    const c = load();
    mutate(c);
    expect(findings(c).some((f) => where.test(f))).toBe(true);
  });

  it('requires the room binding and migration while v2 is enabled', () => {
    const c = load();
    delete c.env.staging['durable_objects'];
    delete c.env.staging['migrations'];
    expect(findings(c)).toHaveLength(2);
    (c.env.staging['vars'] as Scope)['PENDANT']='off';
    expect(findings(c)).toEqual([]);
  });
});

describe('the deployment configuration', () => {
  it('carries the binding, the migration and the switch to staging and nothing of them to production', () => {
    const out = deployConfig(load(), { requireRealAccount: false, authReady: true }) as Config;
    expect(out.env.staging['durable_objects']).toEqual(EXPECTED_PENDANT_DURABLE_OBJECTS);
    expect(out.env.staging['migrations']).toEqual(EXPECTED_PENDANT_MIGRATIONS);
    expect((out.env.staging['vars'] as Scope)['PENDANT']).toBe('v2');
    for (const key of ['durable_objects', 'migrations', 'exports']) expect(out).not.toHaveProperty(key);
    expect(out['vars']).not.toHaveProperty('PENDANT');
  });
});
