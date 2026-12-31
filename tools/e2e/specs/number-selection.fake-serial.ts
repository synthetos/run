import { expect, test } from './fixtures.ts';
import { machineWorker } from './machineWorker.ts';
import { numberSelection } from './numberSelection.ts';
import { connect } from './wizardPage.ts';

test('selecting a number in Stock and Add a tool while connected', async ({ page }) => {
  const worker = await machineWorker(page);
  await connect(worker);
  const reads = () => worker.evaluate(() => {
    type Port = { endpoint: { transcript: { entries(): { kind: string }[] } } };
    const fake = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: Port[] } }).__RUN_FAKE_SERIAL__;
    return fake.ports.at(-1)!.endpoint.transcript.entries().filter(e => e.kind === 'host-read').length;
  });
  await numberSelection(page, async () => {
    const before = await reads();
    await expect.poll(reads).toBeGreaterThan(before);
  });
});
