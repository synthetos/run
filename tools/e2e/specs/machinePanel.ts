import type { Page } from '@playwright/test';

/** Free height under the last control of the machine panel, px. Below 0 the panel scrolls. */
export const panelSpare = (page: Page): Promise<number> => page.locator('.run-inspector').evaluate((panel) =>
  panel.getBoundingClientRect().bottom - Math.max(...[...panel.querySelectorAll('.insp')].map((n) => n.getBoundingClientRect().bottom)) - panel.scrollTop);
