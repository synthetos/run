import { afterEach, expect, it, vi } from 'vitest';
import { RPC_VERSION } from '../src/machine-worker/rpc.ts';

const { handle, Lock, pulse } = vi.hoisted(() => ({ handle: vi.fn(), pulse: vi.fn(), Lock: vi.fn() }));
vi.mock('../src/machine-worker/hostCore.ts', () => ({
  realClock: vi.fn(), workerPlatform: vi.fn(), MachineWorkerCore: class { handle = handle; get session() { return { watchPage: () => pulse }; } },
}));
vi.mock('../src/machine-worker/machineLock.ts', () => ({ MachineLock: Lock }));
vi.mock('../src/machine-worker/stopService.ts', () => ({ MachineStopService: Lock }));
vi.mock('../src/machine-worker/transport.ts', () => ({ createTransportSource: vi.fn() }));
vi.mock('../src/machine-worker/stopChannel.ts', () => ({ browserLocks: vi.fn(), openStopChannel: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

it('refuses and closes when the successful subscription cannot be posted', async () => {
  const { sendReply } = await import('../src/machine-worker/reply.ts');
  const answer = { ok: true, kind: 'subscribe' };
  const postMessage = vi.fn().mockImplementationOnce(() => { throw new Error('uncloneable'); });
  const close = vi.fn();
  sendReply(Promise.resolve(answer) as Parameters<typeof sendReply>[0], { postMessage, close } as unknown as MessagePort, answer);
  await Promise.resolve();
  expect(postMessage.mock.calls).toEqual([[answer], [{
    v: RPC_VERSION, kind: 'subscribe', ok: false, code: 'unavailable', message: 'The worker could not complete the request.',
  }]]);
  expect(close).toHaveBeenCalledTimes(1);
});

it.each(['machine', 'firmware'])('%s worker replies once on host rejection without exposing the error', async name => {
  const listen = vi.fn();
  vi.stubGlobal('addEventListener', listen);
  vi.stubGlobal('location', { origin: 'https://example.invalid' });
  if (name === 'machine') await import('../src/machine-worker/machine.worker.ts');
  else await import('../src/machine-worker/firmware.worker.ts');
  const receive = listen.mock.calls.find(([type]) => type === 'message')![1];
  if (name === 'machine') {
    const data = { kind: 'pagePulse', epoch: 1, sequence: 2, visible: true };
    receive({ data: { ...data, sequence: -1 }, ports: [] });
    receive({ data: { ...data, visible: 'false' }, ports: [] });
    receive({ data, ports: [] });
    expect(pulse).toHaveBeenCalledExactlyOnceWith(1, 2, true);
  }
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

it.each([
  { ok: true, kind: 'status' },
  { ok: false, kind: 'subscribe' },
])('closes a resolved $kind reply after posting it', async answer => {
  const { sendReply } = await import('../src/machine-worker/reply.ts');
  const port = { postMessage: vi.fn(), close: vi.fn() };
  sendReply(Promise.resolve(answer) as Parameters<typeof sendReply>[0], port as unknown as MessagePort, answer);
  await Promise.resolve();
  expect(port.postMessage).toHaveBeenCalledExactlyOnceWith(answer);
  expect(port.close).toHaveBeenCalledTimes(1);
  expect(port.postMessage).toHaveBeenCalledBefore(port.close);
});

it.each([['read', 'read'], ['unknown', 'invalid']])('identifies rejected %s requests as %s', async (kind, expected) => {
  const { sendReply } = await import('../src/machine-worker/reply.ts');
  const port = { postMessage: vi.fn(), close: vi.fn() };
  sendReply(Promise.reject(Error('private')), port as unknown as MessagePort, { v: RPC_VERSION, kind });
  await Promise.resolve();
  expect(port.postMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    kind: expected, ok: false, code: 'unavailable',
  }));
  expect(port.close).toHaveBeenCalledTimes(1);
});
