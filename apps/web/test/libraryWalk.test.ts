import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { ProjectsView } from '../src/projects/ProjectsView.tsx';
import { projectsState } from '../src/projects/store.ts';
import { toolStore } from '../src/workspace/library.ts';
import { ToolsView } from '../src/workspace/views/tools/ToolsView.tsx';
import { PreferencesView } from '../src/workspace/views/PreferencesView.tsx';

it('keeps a single native button in the tab order per tool', () => {
  const html = renderToString(h(ToolsView, null));
  const rows = html.match(/<tr[^>]*data-tool-row[^>]*>/g) ?? [];
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.join('')).not.toContain('tabindex="0"');
  expect(html.match(/class="row-link"/g)).toHaveLength(rows.length);
});

it('names the action for an empty tool library', () => {
  const previous = toolStore.value.peek();
  try {
    toolStore.value.value = [];
    expect(renderToString(h(ToolsView, null))).toContain('No tools yet. Choose Add a tool.');
  } finally { toolStore.value.value = previous; }
});

it('offers both ways to start only after projects load', () => {
  const previous = projectsState.peek();
  const render = () => renderToString(h(ProjectsView, { onView: () => undefined }));
  try {
    projectsState.value = { loaded: false, persistent: true, list: [] };
    expect(render()).not.toContain('No projects');
    projectsState.value = { ...projectsState.value, loaded: true };
    expect(render()).toContain('Choose New project to add files.');
    const html = render();
    expect(html).toContain('>Import project</button>');
    expect(html).toContain('>Import all projects</button>');
    expect(html).toContain('Choose Import project for a ZIP from Download project.');
    expect(html).toContain('Choose Import all projects for a ZIP from Download all projects.');
  } finally { projectsState.value = previous; }
});

it('gives the Preferences theme button its visible name', () => {
  const html = renderToString(h(PreferencesView, { build: { version: '1', sha: 'abcdef' } }));
  expect(html).toContain('aria-label="Toggle day/night mode">Toggle day/night mode</button>');
});

it('distinguishes the scrollable controls from the Preferences landmark', () => {
  const html = renderToString(h(PreferencesView, { build: { version: '1', sha: 'abcdef' } }));
  expect(html).toContain('role="region" aria-label="Preference controls"');
});
