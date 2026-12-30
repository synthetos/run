/**
 * The phone pendant relay's wiring in workers/run/wrangler.jsonc (design study slice 1a; owner decision 2026-12-28,
 * option a). Staging only:
 * - `durable_objects`: exactly one binding, PENDANT_ROOMS, to this Worker's own PendantRoom class;
 * - `migrations`: exactly one step creating that class with SQLite storage, and no other class lifecycle change;
 * - `vars.PENDANT`: 'v2' for the native app or 'off' to disable it.
 * The binding and the migration come together or not at all. Production holds none of them: the top-level allowlist
 * (wranglerConfig.ts) refuses both keys there, and `migrations` would otherwise be inherited by every environment.
 *
 * The legacy `migrations` list is used rather than the newer `exports` map because it is the form the pinned wrangler
 * and Cloudflare's rollback rules document longest; the two cannot be mixed, so `exports` stays refused everywhere.
 * Cloudflare refuses to roll back across a class lifecycle change, so the deploy that first carries this cannot be
 * undone by the smoke-test rollback (docs/ops/worker.md, "What rolls back").
 */
export const EXPECTED_PENDANT_DURABLE_OBJECTS = { bindings: [{ name: 'PENDANT_ROOMS', class_name: 'PendantRoom' }] } as const;
export const EXPECTED_PENDANT_MIGRATIONS = [{ tag: 'pendant-v1', new_sqlite_classes: ['PendantRoom'] }] as const;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Checks env.staging's pendant keys; `add` records a finding for the scope. */
export function checkPendantStaging(scope: Record<string, unknown>, add: (message: string) => void): void {
  const bound = 'durable_objects' in scope;
  const migrated = 'migrations' in scope;
  const vars = scope['vars'] as Record<string, unknown> | undefined;
  if (!bound && !migrated && vars?.['PENDANT'] !== 'v2') return;
  if (!same(scope['durable_objects'], EXPECTED_PENDANT_DURABLE_OBJECTS)) {
    add(`durable_objects must be exactly ${JSON.stringify(EXPECTED_PENDANT_DURABLE_OBJECTS)} (the pendant rooms, this Worker's own class)`);
  }
  if (!same(scope['migrations'], EXPECTED_PENDANT_MIGRATIONS)) {
    add(`migrations must be exactly ${JSON.stringify(EXPECTED_PENDANT_MIGRATIONS)} (one SQLite class, no other lifecycle change)`);
  }
}

/** The browser relay is retired. Production must omit the switch. */
export function validPendantVar(value: unknown, environment: 'production' | 'staging'): boolean {
  if (value === undefined) return true;
  return environment === 'staging' && (value === 'v2' || value === 'off');
}
