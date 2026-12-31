import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { activeJob, activeJobStore, SEED_JOB } from '../src/workspace/jobModel.ts';
import { JobBedEditor } from '../src/workspace/views/SetupView.tsx';
import { miniHost } from './miniDom.ts';

it('keeps a focused bed draft for the same job and drops it on a job switch', () => {
  const before = activeJob.peek();
  const host = miniHost();
  const container = host as unknown as Element;
  const draw = () => act(() => render(h(JobBedEditor, null), container));
  const width = () => host.find('data-setup', 'bed')!.find('step', '1')!;
  try {
    activeJobStore.value.value = SEED_JOB;
    draw();
    const first = width();
    Object.assign(document, { activeElement: first });
    first.enter('12.');
    draw();
    expect(width()).toBe(first);
    expect(first.value).toBe('12.');

    const next = { ...SEED_JOB, id: 'other-job' };
    activeJobStore.value.value = next;
    draw();
    first.dispatchEvent(new Event('change'));
    expect(activeJob.peek()!.setup.bed.width).toBe(next.setup.bed.width);
    expect(width()).not.toBe(first);
    expect(width().value).toBe(String(next.setup.bed.width));
  } finally {
    render(null, container);
    vi.unstubAllGlobals();
    activeJobStore.value.value = before;
  }
});
