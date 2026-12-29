/**
 * Rate counts under concurrency (red-team review 3 of the pendant relay, T1). D1 serializes each statement but not a
 * request's several statements, so concurrent requests can all read a count below its limit before any of them
 * writes. The database here yields one macrotask before every statement, so concurrent counts interleave that way:
 * every read first, then every write.
 *
 * The rule under test: the fine (/64) count is incremented first, and the coarse (/48) count only when the fine
 * count's new value is within its limit. Each value of one count is returned to exactly one request, so from one /64
 * at most the /64 limit reaches the /48: the /48 count never passes the /64 limit, with no overshoot.
 */
import { describe, expect, it } from 'vitest';
import { AuthStore, type AuthDatabase } from '../src/authStore.ts';
import { authDatabase } from './authHarness.ts';

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** The harness database, but every statement waits one macrotask before it runs. */
function racingDatabase(): ReturnType<typeof authDatabase> {
  const inner = authDatabase();
  const db: AuthDatabase = {
    prepare(text) {
      const statement = inner.db.prepare(text);
      const self = {
        bind(...values: unknown[]) {
          statement.bind(...values);
          return self;
        },
        first: async <T>() => {
          await tick();
          return statement.first<T>();
        },
        run: async () => {
          await tick();
          return statement.run();
        },
      };
      return self;
    },
  };
  return { db, sql: inner.sql };
}

const count = (sql: ReturnType<typeof authDatabase>['sql'], bucket: string): number =>
  (sql.prepare('SELECT count FROM login_rate WHERE bucket=?').get(bucket) as { count: number } | undefined)?.count ?? 0;

describe('rate counts under concurrency', () => {
  it('70 at once from one /64: exactly the /64 limit allowed, and the /48 counts only those', async () => {
    const { db, sql } = racingDatabase();
    const store = new AuthStore(db);
    const buckets = [{ bucket: 'fine:1', limit: 20 }, { bucket: 'coarse:1', limit: 320 }];
    const results = await Promise.all(Array.from({ length: 70 }, () => store.countRate(buckets, 1000)));
    expect(results.filter(Boolean)).toHaveLength(20);
    // The /64 count passes its limit (each concurrent refusal adds one); the /48 count does not.
    expect(count(sql, 'fine:1')).toBe(70);
    expect(count(sql, 'coarse:1')).toBe(20);
  });

  it('one /64 cannot fill its /48: another /64 in it is still allowed', async () => {
    const { db } = racingDatabase();
    const store = new AuthStore(db);
    const flood = [{ bucket: 'fine:a', limit: 20 }, { bucket: 'coarse:1', limit: 80 }];
    await Promise.all(Array.from({ length: 200 }, () => store.countRate(flood, 1000)));
    expect(await store.countRate([{ bucket: 'fine:b', limit: 20 }, { bucket: 'coarse:1', limit: 80 }], 1000)).toBe(true);
  });

  it('a request the /48 refuses after the /64 admitted it is refused', async () => {
    const { db, sql } = racingDatabase();
    const store = new AuthStore(db);
    sql.prepare('INSERT INTO login_rate(bucket,count,expires_at) VALUES(?,?,?)').run('coarse:1', 79, 2000);
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => store.countRate([{ bucket: `fine:${i}`, limit: 20 }, { bucket: 'coarse:1', limit: 80 }], 1000)));
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});
