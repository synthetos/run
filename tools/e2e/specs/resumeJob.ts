/** Resume from a stop of a job, as a person does it: press again when Run says the board is still answering. */
import type { Locator, Worker } from '@playwright/test';
import { expect } from './fixtures.ts';
import { phase, press, session } from './jobFlow.ts';

export async function pressResume(worker: Worker, card: Locator): Promise<void> {
  const from = await phase(worker);
  const resume = card.locator('[data-machine-control="resume"]');
  const answering = card.getByText('The controller is still answering.');
  await press(resume);
  await expect.poll(async () => await phase(worker) !== from || await answering.isVisible(), { timeout: 10_000 }).toBe(true);
  if (await phase(worker) !== from) return;
  // resume.ts refuses Resume during a routine read. Press once more, after the last override reply (sse).
  const replies = async () => (await session(worker) as { values?: Record<string, { at: number }> }).values;
  const last = (await replies())?.['sse']?.at ?? -1;
  await expect.poll(async () => {
    const values = await replies();
    return (values?.['sse']?.at ?? -1) > Math.max(last, values?.['mfo']?.at ?? -1);
  }, { intervals: [50] }).toBe(true);
  await expect(answering).toBeVisible();
  await resume.click();
}
