import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

const invalid = '(test invalid number)\n\nG21 G90 G17\nG1 X10 F600\n(next line is invalid)\n\nG1 X12.3.4\nG1 X40\nM30\n';
const cases = [
  { name: 'broken', code: invalid, line: 7 },
  { name: 'later', code: invalid.replace('(next', '(note)\n'.repeat(75) + '(next'), line: 82 },
  { name: 'impossible', code: invalid.replace('G1 X12.3.4', 'G2 X30 Y0 R2'), line: 7 },
  { name: 'offset', code: 'G21 G90 G94 G17\nT2 M6\nG43 H2\nG1 Z-2 F60\nG1 X30 F600\nG49\nM30\n', line: 3 },
];

for (const { name, code, line } of cases) {
  test('Show in G-code keeps the physical line for ' + name, async ({ page }) => {
    await page.goto('/');
    await ready(page);
    await page.locator('[data-region=job] [data-preview=file]').setInputFiles({ name: name + '.nc', mimeType: 'text/plain', buffer: Buffer.from(code) });
    await page.locator('[data-region=rail] [data-view=analyze]').click();
    await page.getByRole('button', { name: 'Show in G-code' }).first().click();
    const slider = page.locator('#preview-scrub');
    await expect(slider).toHaveValue(String(line), { timeout: 2000 });
    await expect(slider).toHaveAttribute('aria-valuetext', 'highlighting up to file line ' + line);
    await expect(page.locator('[data-preview=scrub-line]')).toHaveText('file line ' + line);
    await expect(page.locator('[data-gcode=finding-detail]')).toContainText('Line ' + line + ':');
    if (name === 'offset') {
      await page.locator('[data-region=rail] [data-view=analyze]').click();
      const choices = page.getByRole('button', { name: 'Must fix Line 3' });
      await expect(choices).toHaveCount(2);
      await choices.nth(1).click();
      await expect(page.locator('[data-analyze=blocked]:visible')).toContainText('H words');
      await page.getByRole('button', { name: 'Show in G-code' }).click();
      await expect(page.locator('[data-gcode=finding-detail]')).toContainText('H words');
    }
    await expect(page.locator('.preview-row[data-line="' + line + '"]')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.preview-row[data-line="' + (line + 1) + '"]')).not.toHaveAttribute('data-highlight', 'true');
    await slider.fill('1');
    await expect(page.locator('[data-preview=scrub-line]')).toHaveText('file line 1');
  });
}
