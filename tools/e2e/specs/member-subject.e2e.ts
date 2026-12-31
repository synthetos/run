import { expect, test } from './fixtures.ts';
import { memberPage } from './memberFixture.ts';

for (const operation of ['create', 'upload', 'delete', 'retry']) {
  test('a cookie swap blocks stale ' + operation + ' and preserves the original queue', async ({ page }) => {
    const { change, view, act, seed, alice } = await memberPage(page, 'light');
    await change('alice', true);
    await view('projects');
    if (operation === 'delete' || operation === 'upload') {
      await act('project-new');
      await expect.poll(() => alice.ofKind('project').length).toBe(1);
    }
    await expect.poll(() => page.evaluate(() => {
      const stored = localStorage.getItem('run.cloud-cache.usr_alice');
      return stored && JSON.parse(stored).pending.length;
    })).toBe(0);
    // Replace the cookie-backed service without a focus event in Alice's document.
    const bob = await seed();
    const attempts: string[] = [];
    let pending = '';
    let retry = operation === 'retry';
    let reads = 0;
    await page.route('**/api/session', route => {
      reads++;
      return route.fulfill({ json: { account: { subject: 'usr_bob', display: '@bob' }, signIn: true } });
    });
    await page.route(/\/api\/(?:records|files)\//, async route => {
      const req = route.request();
      const owner = req.headers()['x-synthetos-subject'];
      if (owner === 'usr_bob') return route.fallback();
      attempts.push([owner, req.method(), new URL(req.url()).pathname.split('/')[2]].join(' '));
      if (retry) {
        retry = false;
        return route.fulfill({ status: 500, json: { error: 'failed' } });
      }
      pending = await page.evaluate(() => localStorage.getItem('run.cloud-cache.usr_alice') ?? '');
      await route.fulfill({ status: 409, json: { error: 'subject_mismatch' } });
    });
    if (operation === 'delete') {
      await page.getByRole('button', { name: 'Project menu' }).click();
      await act('project-delete');
      await act('project-confirm-delete');
    } else if (operation === 'upload') {
      await page.locator('[data-project=file-input]').setInputFiles({ name: 'alice.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90\nM2\n') });
    } else await act('project-new');
    await expect.poll(() => attempts.length).toBe(operation === 'retry' ? 2 : 1);
    expect(attempts).toEqual(Array(operation === 'retry' ? 2 : 1).fill('usr_alice ' + (operation === 'delete' ? 'DELETE records' : operation === 'upload' ? 'PUT files' : 'PUT records')));
    await expect(page.locator('.account-button')).toHaveAccessibleName(/@bob/, { timeout: 15_000 });
    expect(reads).toBeGreaterThanOrEqual(2);
    expect(JSON.parse(pending).pending).toHaveLength(1);
    expect(await page.evaluate(() => localStorage.getItem('run.cloud-cache.usr_alice'))).toBe(pending);
    expect(bob.ofKind('project')).toEqual([]);
    expect(bob.files.size).toBe(0);
  });
}

test('a failed subject recheck leaves the queue paused until its owner returns', async ({ page }) => {
  const { alice, change, view, act, refresh } = await memberPage(page, 'light');
  await change('alice', true);
  await view('projects');
  const writes: string[] = [];
  await page.route('**/api/records/project/*', route => {
    writes.push(route.request().headers()['x-synthetos-subject'] ?? '');
    if (writes.length === 1) return route.fulfill({ status: 409, json: { error: 'subject_mismatch' } });
    return route.fallback();
  });
  await page.route('**/api/session', route => route.fulfill({ status: 503, json: { unavailable: true } }), { times: 1 });
  const failed = page.waitForResponse(r => r.url().endsWith('/api/session') && r.status() === 503);
  await act('project-new');
  await failed;
  await act('project-new');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('run.cloud-cache.usr_alice')!).pending.length)).toBe(2);
  expect(writes).toEqual(['usr_alice']);
  expect(alice.ofKind('project')).toEqual([]);
  await refresh('alice');
  await expect.poll(() => alice.ofKind('project').length).toBe(2);
  expect(writes).toEqual(['usr_alice', 'usr_alice', 'usr_alice']);
  await expect(page.locator('.account-button')).toHaveAccessibleName(/Saved to your account/);
});
