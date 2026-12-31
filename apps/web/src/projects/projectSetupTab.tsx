import { h, type ComponentChild } from 'preact';
import { jobStep } from '../workspace/jobWorkflow.ts';
import { toolDisplayName } from '../workspace/tools/displayName.ts';
import { activeJob, stockFootprint } from '../workspace/jobModel.ts';
import { projectTools } from '../workspace/demoTools.ts';
import { allMaterials, machineRevision, machineStore } from '../workspace/library.ts';
import { reportProjectError, withProjects as act } from './browserStore.ts';
import type { Project, ProjectSetup, RecordRef } from './store.ts';

function stockText(): string {
  const job = activeJob.value;
  if (job === null) return 'Not recorded';
  const s = job.setup.stock;
  const { w, d } = stockFootprint(s);
  const shape = s.shape === 'round' ? `Round ⌀${s.diameter ?? w}` : `${s.shape === 'sheet' ? 'Sheet' : 'Block'} ${w} × ${d}`;
  return `${shape} × ${s.thickness} mm`;
}

function recordedChoice(label: string, saved: RecordRef | null, choices: readonly RecordRef[], choose: (item: RecordRef | null) => void): ComponentChild {
  const missing = saved && !choices.some(c => c.id === saved.id && (saved.version === undefined || saved.version === c.version));
  const select = h('select', {
    value: missing ? ':recorded' : saved?.id ?? '', 'aria-label': label,
    onChange: (e: Event) => {
      const id = (e.currentTarget as HTMLSelectElement).value;
      if (id !== ':recorded') choose(choices.find(c => c.id === id) ?? null);
    },
  },
  h('option', { value: '' }, !saved && !choices.length && label === 'Machine' ? 'Add a machine in Library → Machines' : 'Not recorded'),
  missing ? h('option', { value: ':recorded' }, saved.name) : null,
  choices.map(c => h('option', { key: c.id, value: c.id }, c.name)));
  return missing ? h('div', null, select, h('div', { class: 'ref-version' }, saved.name + ' (recorded version unavailable)')) : select;
}

export function SetupSection({ project, onView }: { readonly project: Project; readonly onView: (view: string) => void }): ComponentChild {
  const setup = project.setup;
  const useStock = () => {
    const job = activeJob.value;
    if (job) save({ ...setup, stock: { id: 'setup.stock', name: stockText() }, stockSnapshot: structuredClone(job.setup.stock) });
  };
  const save = (next: ProjectSetup): void => void act((s) => s.setSetup(project.id, next, project)).catch(reportProjectError);
  const machines = machineStore.value.value;
  const materials = allMaterials.value;
  const tools = projectTools(project);
  const recorded = new Map(setup.tools.map(t => [t.id, t]));
  const available = tools.map(t => ({ id: t.tool.id, name: toolDisplayName(t.tool), version: t.tool.version, number: t.number }));
  const missing = setup.tools.filter(t => !available.some(a => a.id === t.id &&
    (t.version === undefined || a.version === t.version) && (t.number === undefined || a.number === t.number)));
  return h(
    'div',
    { class: 'project-setup', 'data-project': 'setup' },
    h('div', { class: 'setup-refs' },
    h('span', null, 'Machine'),
    recordedChoice('Machine', setup.machine, machines.map(m => ({ id: m.id, name: m.name, version: machineRevision(m) })),
      machine => save({ ...setup, machine })),
    h('span', null, 'Material'),
    recordedChoice('Material', setup.material, materials.map(({ material: m }) => ({ id: m.id, name: m.name, version: m.version })),
      material => save({ ...setup, material })),
    h('button', { type: 'button', class: 'small quiet-link', 'data-action': 'project-go-stock', onClick: () => { jobStep.value = 'stock'; onView('job'); } }, 'Stock'),
    h(
      'div',
      null,
      setup.stock === null ? h('span', { class: 'fine' }, 'Not recorded. ') : h('span', null, setup.stock.name, ' '),
      h('button', { type: 'button', class: 'small quiet-link', 'data-action': 'project-use-stock',
        disabled: !activeJob.value, title: activeJob.value ? undefined : 'No job is open yet.',
        onClick: activeJob.value ? useStock : undefined }, setup.stock === null ? 'Use the stock from Job' : 'Update from Job'),
    ),
    ),
    h('div', { class: 'project-tools' }, h('h2', { class: 'tan-label' }, 'Tools used'),
    h(
      'div',
      { class: 'tool-picks', role: 'group', 'aria-label': 'Tools used' },
      [...missing, ...available.filter(a => !missing.some(t => t.id === a.id))].map(t => {
        const picked = recorded.has(t.id);
        const label = (t.number === undefined ? '' : 'T' + t.number + ' ') + t.name +
          (missing.includes(t) ? ' (recorded version unavailable)' : '');
        return h('button', {
          type: 'button', key: t.id, class: 'tool-chip', 'aria-pressed': picked ? 'true' : 'false', title: label,
          onClick: () => save({ ...setup, tools: picked ? setup.tools.filter(x => x.id !== t.id) : [...setup.tools, t] }),
        }, label);
      }),
    )),
  );
}
