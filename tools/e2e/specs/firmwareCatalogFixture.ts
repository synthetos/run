/**
 * Deterministic public API metadata; browser tests never contact GitHub. The stub answers with the fail-closed security
 * headers an anonymous document gets on either deployed host (OD-29, OD-40; headers.e2e.ts and headers.staging.ts
 * check every subresource).
 */
import { SECURITY_HEADERS } from '../../../workers/run/src/headers.ts';
import type { Page } from '@playwright/test';
export const FIRMWARE_CATALOG = {
  format: 'synthetos-run/github-releases@1',
  releases: [450.08, 450.07, 450.06, 450.05, 450.04].map(fb => ({
    repo: 'synthetos/TinyG', tag: fb.toFixed(2), file: `tinyg-${fb.toFixed(2)}.hex`,
    date: '2026-11-15T00:00:00Z', notes: 'Release notes from GitHub.', prerelease: true,
    sha256: 'a'.repeat(64), size: 1000, unavailable: null,
  })),
};
/**
 * The newest build in that list, so no update offer appears. For a spec that opens a menu or a dialog on a board at
 * rest: the shared handler (fixtures.ts) would press Not now at any moment and close what the spec just opened.
 */
export const NEWEST_BUILD = { fb: 450.08, fv: 0.97, hv: 8, layout: 10003 } as const;
export async function stubFirmwareCatalog(page: Page, catalog: unknown = FIRMWARE_CATALOG): Promise<void> {
  await page.route('**/api/firmware/releases', route => route.fulfill({ status: 200, headers: { ...SECURITY_HEADERS }, contentType: 'application/json', body: JSON.stringify(catalog) }));
}
