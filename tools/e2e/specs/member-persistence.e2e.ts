import { expect, test } from './fixtures.ts';
import { memberPage } from './memberFixture.ts';

interface Access { keys: string[]; databases: string[]; records: string[] }

test('workspace boot and project edits use only Alice’s namespace or physical device stores', async ({ page }) => {
  const { change, view, act } = await memberPage(page, 'light');
  await page.addInitScript(() => {
    const access: Access = { keys: [], databases: [], records: [] };
    Object.assign(window, { access });
    for (const operation of ['getItem', 'setItem', 'removeItem'] as const) {
      const original = Storage.prototype[operation];
      Object.defineProperty(Storage.prototype, operation, { value(this: Storage, ...args: string[]) {
        access.keys.push(args[0]!);
        return Reflect.apply(original, this, args);
      } });
    }
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args) {
      access.databases.push(args[0]);
      return open.apply(this, args);
    };
    for (const operation of ['get', 'put', 'delete', 'add'] as const) {
      const original = IDBObjectStore.prototype[operation];
      Object.defineProperty(IDBObjectStore.prototype, operation, { value(this: IDBObjectStore, ...args: unknown[]) {
        if (this.transaction.db.name === 'run.ws') access.records.push(String(args[operation === 'get' || operation === 'delete' ? 0 : 1]));
        return Reflect.apply(original, this, args);
      } });
    }
  });
  await change('alice', true);
  await view('projects');
  await act('project-new');
  await page.locator('[data-project-tab=notes]').click();
  await act('project-edit-description');
  await page.fill('#project-description', 'only Alice');
  await expect(page.locator('[data-project-saved]')).toHaveText('Unsaved changes');
  const { keys, databases, records } = await page.evaluate(() => (window as unknown as { access: Access }).access);
  expect(keys).toContain('member/usr_alice/run.project-descriptions.v1');
  expect(keys).toContain('member/usr_alice/run.ws.job.active.v1');
  // Account sync has its own subject key. Physical recovery and safety are shared.
  expect(keys.filter(key => !key.startsWith('member/usr_alice/') && key !== 'run.cloud-cache.usr_alice')).toEqual([]);
  expect(databases).toContain('run.ws');
  expect(databases.filter(db => !['run.ws', 'run-backups', 'device-safety'].includes(db))).toEqual([]);
  // The project DB partitions by record key, including existing account uploads.
  expect(records.length).toBeGreaterThan(0);
  expect(records.filter(key => !/^(account|member)\/usr_alice\//.test(key))).toEqual([]);
});
