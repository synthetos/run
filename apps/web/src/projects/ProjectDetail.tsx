/** Project header, editing actions, files and setup sections. */
import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { SetupFacts } from './stockDrawing.tsx';
import { ProjectOpen } from './projectOverview.tsx';
import { classify, isGcodeFile } from './limits.ts';
import { type AddResult, type Project } from './store.ts';

import { ProjectTabs, useProjectTab } from './projectTabs.tsx';
import { JobRow } from './projectJobs.tsx';
import { useProjectUpload } from './projectMedia.tsx';
import { useProjectFiles } from './projectFilesTab.tsx';
import { DescriptionSection, LinksSection, SetupSection } from './projectSections.tsx';
import { ProjectHead } from './projectHead.tsx';
export function ProjectDetail({ project, onView, onDeleted }: { readonly project: Project; readonly onView: (v: string) => void; readonly onDeleted: () => void }): ComponentChild {
  const [result, setResult] = useState<AddResult | null>(null);
  const tab = useProjectTab(project.id);
  const upload = useProjectUpload(project, (added, refused) => {
    setResult({ added, refused });
    if (tab.active === 'overview' && !project.files.some(isGcodeFile) && !added.some(name => classify(name) === 'gcode')) tab.choose('files');
  });
  const files = useProjectFiles({ project, upload, result, onView });
  return h('article', { class: 'project-detail', 'data-project': 'detail', 'aria-labelledby': 'project-name' },
    h(ProjectHead, { project, onDeleted }),
    upload.input,
    h(ProjectTabs, { tab, count: project.files.length, panels: {
      overview: h('div', { class: project.jobs.length ? 'project-overview has-jobs' : 'project-overview' },
        h(ProjectOpen, { key: project.id, project, onView, upload }),
        project.files.some(isGcodeFile) && h(SetupFacts, { setup: project.setup, compact: project.jobs.length > 0, choose: () => tab.choose('setup') }),
        project.jobs.length > 0 && h('div', { class: 'project-job-list' },
          h('h2', { class: 'tan-label' }, 'Jobs'),
          h('ul', { class: 'file-list', 'data-project': 'jobs' }, project.jobs.map((j) => h(JobRow, { key: j.id, project, job: j, onView }))),
        )),
      files,
      setup: h('div', null,
        h('h2', { class: 'tan-label' }, 'Cut with'),
        h(SetupSection, { project, onView })),
      notes: h('div', { class: 'project-sections' },
        h('section', null,
          h('h2', { class: 'tan-label' }, 'Description'),
          h(DescriptionSection, { project })),
        h('section', null,
          h('h2', { class: 'tan-label' }, 'Links'),
          h(LinksSection, { project }))),
    } }));
}
