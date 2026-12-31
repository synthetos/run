import { expect, it, vi } from 'vitest';
import { renderToString } from 'preact-render-to-string';
import { h } from 'preact';
import { ProjectsSkeleton, waitForProjects } from '../src/projects/projectsSkeleton.tsx';

it('shows the still frame only after 300 ms and cancels a fast load', () => {
  vi.useFakeTimers();
  try {
    let html = '';
    const show = () => { html += renderToString(h(ProjectsSkeleton, null)); };
    waitForProjects(show)();
    waitForProjects(show);
    vi.advanceTimersByTime(299);
    expect(html).toBe('');
    vi.advanceTimersByTime(1);
    expect(html.match(/Loading projects…/g)).toHaveLength(1);
    expect(html).toContain('project-shape');
    expect(html.match(/disabled/g)).toHaveLength(2);
  } finally { vi.useRealTimers(); }
});
