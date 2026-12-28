import { afterEach, expect, it, vi } from 'vitest';
import { RPC_VERSION } from '../src/machine-worker/rpc.ts';

const { handle, Lock } = vi.hoisted(() => ({ handle: vi.fn(), Lock: vi.fn() }));
vi.mock('../src/machine-worker/hostCore.ts', () => ({
  realClock: vi.fn(), workerPlatform: vi.fn(), MachineWorkerCore: class { handle = handle; },
}));
vi.mock('../src/machine-worker/machineLock.ts', () => ({ MachineLock: Lock }));
vi.mock('../src/machine-worker/stopService.ts', () => ({ MachineStopService: Lock }));
vi.mock('../src/machine-worker/transport.ts', () => ({ createTransportSource: vi.fn() }));
vi.mock('../src/machine-worker/stopChannel.ts', () => ({ browserLocks: vi.fn(), openStopChannel: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

it.each(['machine', 'firmware'])('%s worker replies once on host rejection without exposing the error', async name => {
  const listen = vi.fn();
  vi.stubGlobal('addEventListener', listen);
  vi.stubGlobal('location', { origin: 'https://example.invalid' });
  if (name === 'machine') await import('../src/machine-worker/machine.worker.ts');
  else await import('../src/machine-worker/firmware.worker.ts');
  const receive = listen.mock.calls.find(([type]) => type === 'message')![1];
  const reply = { postMessage: vi.fn(), close: vi.fn() };
  handle.mockRejectedValueOnce(new Error('private session details'));
  receive({ data: { v: RPC_VERSION, kind: 'status' }, ports: [reply] });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(reply.postMessage).toHaveBeenCalledExactlyOnceWith({
    v: RPC_VERSION, kind: 'status', ok: false, code: 'unavailable', message: 'The worker could not complete the request.',
  });
  expect(reply.close).toHaveBeenCalledTimes(1);
  const subscription = { postMessage: vi.fn(), close: vi.fn() };
  const answer = { ok: true, kind: 'subscribe' };
  handle.mockResolvedValueOnce(answer);
  receive({ data: { v: RPC_VERSION, kind: 'subscribe' }, ports: [subscription] });
  await Promise.resolve();
  expect(subscription.postMessage).toHaveBeenCalledExactlyOnceWith(answer);
  expect(subscription.close).not.toHaveBeenCalled();
});
