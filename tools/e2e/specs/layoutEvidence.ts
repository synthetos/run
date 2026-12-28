import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures.ts';

export function pageSize(page: Page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    innerWidth, innerHeight,
  }));
}

export async function expectPaneFit(pane: Locator): Promise<void> {
  const size = await pane.evaluate(el => ({
    scrollHeight: el.scrollHeight, clientHeight: el.clientHeight,
    scrollWidth: el.scrollWidth, clientWidth: el.clientWidth,
  }));
  expect(size.scrollHeight <= size.clientHeight && size.scrollWidth <= size.clientWidth,
    `${String(pane)} ${JSON.stringify(size)}`).toBe(true);
}

/** Read the geometry only after the original assertion has finished waiting. */
export async function expectFullView(element: Locator): Promise<void> {
  try {
    await expect(element).toBeInViewport({ ratio: 1 });
  } catch (error) {
    const bounds = await element.evaluate(el => {
      const clips = [];
      for (let p = el.parentElement; p !== null; p = p.parentElement) {
        if (getComputedStyle(p).overflow !== 'visible') clips.push([p.tagName, p.className, p.getBoundingClientRect().toJSON()]);
      }
      return { rect: el.getBoundingClientRect().toJSON(), innerWidth, innerHeight, clips };
    }, undefined, { timeout: 500 }).catch(() => null);
    if (error instanceof Error) error.message += `\n${String(element)} ${JSON.stringify(bounds)}`;
    throw error;
  }
}

/** Preserve the original failure even if the view disappeared during polling. */
export function withBounds(...elements: Locator[]) {
  return async (error: unknown): Promise<never> => {
    if (error instanceof Error) {
      for (const element of elements) {
        const box = await element.boundingBox({ timeout: 500 }).catch(() => null);
        error.message += `\n${String(element)} ${JSON.stringify({ box, viewport: element.page().viewportSize() })}`;
      }
    }
    throw error;
  };
}
