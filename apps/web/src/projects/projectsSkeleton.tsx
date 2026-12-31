import { h, type ComponentChild } from 'preact';
import { useEffect, useState } from 'preact/hooks';

export function waitForProjects(show: () => void): () => void {
  const timer = setTimeout(show, 300);
  return () => clearTimeout(timer);
}

export function DelayedProjects(): ComponentChild {
  const [visible, setVisible] = useState(false);
  useEffect(() => waitForProjects(() => setVisible(true)), []);
  return visible ? h(ProjectsSkeleton, null) : null;
}

export function ProjectsSkeleton(): ComponentChild {
  return h('div', { class: 'projects-view' },
    h('div', { class: 'view-head' }, h('h1', null, 'Projects'),
      h('div', { class: 'view-actions' }, h('button', { disabled: true }, 'More'), h('button', { disabled: true }, 'New project'))),
    h('div', { class: 'projects-layout' },
      h('div', { class: 'project-list-panel' },
        h('div', { class: 'project-list-head', role: 'status' }, 'Loading projects…'),
        [1, 2, 3, 4].map(key => h('div', { key, class: 'project-shape', 'aria-hidden': true }))),
      h('div', { class: 'panel project-placeholder', 'aria-hidden': true }, h('div', null), h('div', null), h('div', null), h('div', null))));
}
