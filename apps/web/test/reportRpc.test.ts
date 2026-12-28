import { expect, it, vi } from 'vitest';
import { MachineWorkerHost } from '../src/machine-worker/host.ts';
import { parseRequest } from '../src/machine-worker/rpc.ts';
import { workspaceRole } from '../src/machine-worker/workspaceRole.ts';

const transcript = { v: 3, kind: 'transcript' } as const;

it.each([0, -1, 1.5, '1', Number.MAX_SAFE_INTEGER + 1, Infinity, NaN])('rejects transcript cursor %s', report => {
  expect(parseRequest({ ...transcript, report })).toBeNull();
});

it('rejects extra fields even with a valid report cursor', () => {
  expect(parseRequest({ ...transcript, report: 1, other: 0 })).toBeNull();
});

it('passes count and cursor through the host without a full or flash export', async () => {
  const host = new MachineWorkerHost({ kind: 'fake', request: async () => null });
  const flash = { jsonl: 'firmware', events: 1, entryJson: null };
  const download = vi.spyOn(host.flash, 'flashTranscript').mockReturnValue(flash);
  const read = vi.spyOn(host.session.transcript, 'read')
    .mockResolvedValueOnce({ ok: true, cursor: 7, events: 400, jsonl: '' })
    .mockResolvedValueOnce({ ok: true, events: 200, jsonl: 'tail' });
  expect(await host.handle({ ...transcript, report: 'count' })).toEqual({
    ...transcript, ok: true, cursor: 7, events: 400, jsonl: '',
  });
  expect(await host.handle({ ...transcript, report: 7 })).toEqual({
    ...transcript, ok: true, events: 200, jsonl: 'tail',
  });
  expect(read.mock.calls).toEqual([['count'], [7]]);
  expect(download).not.toHaveBeenCalled();
  read.mockResolvedValueOnce({ ok: true, events: 400, jsonl: 'full' });
  expect(await host.handle(transcript)).toEqual({ ...transcript, ok: true, events: 400, jsonl: 'full', flash });
  expect(download).toHaveBeenCalledOnce();
});

it.each(['job', 'motion'] as const)('waits for the final %s Resume decision and forwards its refusal', async kind => {
  let resolve!: (value: unknown) => void;
  const decision = new Promise<unknown>(done => { resolve = done; });
  const resumeChecked = vi.fn(() => decision);
  const session = { resumeChecked, request: () => ({ allowed: true }) } as unknown as Parameters<typeof workspaceRole.extra>[1];
  const reply = workspaceRole.extra(kind === 'job' ? {
    v: 3, kind, command: { op: 'resume', skip: false, spindleRestart: true },
  } : {
    v: 3, kind, command: { op: 'resume' },
  }, session, () => null);
  expect(resumeChecked).toHaveBeenCalledExactlyOnceWith(kind === 'job'
    ? { intent: 'resume', skip: false, spindleRestart: true } : { intent: 'resume' });
  expect(reply).toBeInstanceOf(Promise);
  resolve({ allowed: false, reason: 'Replay refused', remedy: 'Review', citation: 'test' });
  await expect(reply).resolves.toMatchObject({ kind, ok: false, code: 'denied', message: 'Replay refused' });
});
