// Run against the same loopback server as capture.mjs.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(new URL('../../../tools/e2e/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const url = new URL(process.argv[2] ?? 'http://127.0.0.1:8766/docs/design/workspace-prototype/');
assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));

test('workspace preview interactions', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  await page.route('**/*', route => new URL(route.request().url()).origin === url.origin ? route.continue() : route.abort());
  await page.goto(url.href);

  await t.test('fixture paths accept relative segments and keep the last good drawing on refusal', async () => {
    const load = text => page.evaluate(svg => window.reviewApi.importFixture('bed.svg', svg), text);
    assert.equal(await load('<svg><path d="M10 20 h120 v60 H10 Z"/><circle cx="30" cy="40" r="2"/></svg>'), true);
    const meta = page.locator('#fixture-meta');
    assert.equal(await meta.textContent(), 'bed.svg · 120 × 60 mm · 1 hole');
    assert.equal(await load('<svg><circle cx="1" cy="1" r="1"/></svg>'), false);
    assert.equal(await meta.textContent(), 'bed.svg · 120 × 60 mm · 1 hole');
  });

  await t.test('tool changes pause the line display and disable overrides', async () => {
    await page.selectOption('#scenario', 'running');
    assert.equal(await page.isEnabled('#ovr-feed'), true);
    await page.selectOption('#scenario', 'toolchange');
    assert.equal(await page.textContent('#live-line'), 'Stopped before line 71 · tool change');
    assert.equal(await page.isEnabled('#ovr-feed'), false);
  });

  await t.test('a simulated failure offers recovery before restarting the write', async () => {
    await page.evaluate(() => window.reviewApi.openUpdate(2, 'failed'));
    const action = page.locator('#dialog-action');
    assert.equal(await action.textContent(), 'Start recovery');
    await action.click();
    assert.equal(await action.textContent(), 'Bootloader answered');
    await action.click();
    assert.equal(await action.isDisabled(), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.isHidden('#dialog-wrap'), true);
  });
  assert.deepEqual(errors, []);
});
