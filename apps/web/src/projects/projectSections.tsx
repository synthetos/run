import { jobStep } from '../workspace/jobWorkflow.ts';
import { toolDisplayName } from '../workspace/tools/displayName.ts';
/** Project descriptions, links and setup references. */
import { usePendingEdit } from './pendingEdit.ts';
import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { Icon } from '../workspace/icons.ts';
import { activeJob, stockFootprint } from '../workspace/jobModel.ts';
import { allMaterials, hostOf, machineRevision, machineStore, safeExternalLink, toolStore } from '../workspace/library.ts';
import { Dismissable } from '../workspace/notes/Dismissable.tsx';
import { reportProjectError, withProjects as act } from './browserStore.ts';
import { descriptionDrafts, rememberDescription } from './descriptionDrafts.ts';
import { Description } from './description.tsx';
import { DescriptionError } from './descriptionError.ts';
import { type Project, type ProjectSetup, type RecordRef } from './store.ts';

export function DescriptionSection({ project }: { readonly project: Project }): ComponentChild {
  const draft = descriptionDrafts.peek().get(project.id);
  const [editing, setEditing] = useState(draft !== undefined);
  const [text, setText] = useState(draft?.text ?? project.description);
  const [original, setOriginal] = useState(draft?.base ?? project);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const begin = (): void => {
    setText(project.description);
    setOriginal(project);
    setError(null);
    setEditing(true);
  };
  const save = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      if (text !== original.description) await act(s => s.describe(project.id, text, original));
      const current = descriptionDrafts.peek().get(project.id);
      if (current?.base === original && current.text === text) rememberDescription(original, original.description);
      setEditing(false);
    } catch (e) {
      setError(e instanceof DescriptionError ? e.message : 'Could not save your description. Keep this tab open and try again.');
    } finally { setSaving(false); }
  };
  if (!editing) {
    return h(
      'div',
      null,
      project.description.trim() === '' ? h('p', { class: 'fine' }, 'Add notes about this project.') : h(Description, { text: project.description }),
      h('button', { type: 'button', class: 'small quiet-link', 'data-action': 'project-edit-description', onClick: begin }, Icon('edit', 13), project.description.trim() === '' ? 'Write a description' : 'Edit'),
    );
  }
  return h(
    'div',
    { class: 'description-edit' },
    h('label', { class: 'sr-only', for: 'project-description' }, 'Description'),
    h('textarea', { id: 'project-description', value: text, disabled: saving, rows: 7, 'data-project': 'description-input', onInput: (e: Event) => {
      const value = (e.currentTarget as HTMLTextAreaElement).value;
      setText(value);
      rememberDescription(original, value);
    } }),
    error === null ? null : h('p', { class: 'fine tone-warn', role: 'alert' }, error),
    h(Dismissable, { id: 'projects/description-format', label: 'the formatting help', inNotes: false }, h('p', { class: 'fine' }, 'Leave a blank line between paragraphs. Start lists with - or 1. Use **bold** or [title](web address).')),
    h(
      'div',
      { class: 'edit-actions' },
      h(
        'button',
        {
          type: 'button',
          class: 'small primary',
          'data-action': 'project-save-description',
          disabled: saving,
          onClick: () => void save(),
        },
        'Save description',
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'small',
          'data-action': 'project-cancel-description', disabled: saving,
          onClick: () => {
            rememberDescription(original, original.description);
            setText(project.description);
            setEditing(false);
          },
        },
        'Cancel',
      ),
    ),
  );
}

export function LinksSection({ project }: { readonly project: Project }): ComponentChild {
  const [base, setBase] = useState<Project | null>(null);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  usePendingEdit(Boolean(title || url));
  const [error, setError] = useState<string | null>(null);
  return h(
    'div',
    null,
    project.links.length === 0
      ? h('p', { class: 'fine' }, 'Add drawings, videos or a forum thread.')
      : h(
          'ul',
          { class: 'link-list' },
          project.links.map((l) => {
            const safe = safeExternalLink(l.url);
            return h(
              'li',
              { key: l.id },
              Icon('link', 15),
              safe === null ? h('span', null, l.title) : h('a', { href: safe.href, rel: safe.rel, target: safe.target, title: safe.href }, l.title, ' ', h('small', null, hostOf(safe.href))),
              h('button', { type: 'button', class: 'small icon-button quiet', 'aria-label': `Remove the link ${l.title}`, 'data-action': 'project-remove-link', onClick: () => void act((s) => s.removeLink(project.id, l.id, project)).catch(reportProjectError) }, Icon('trash', 14)),
            );
          }),
        ),
    h(
      'form',
      {
        class: 'link-form',
        onSubmit: (e: Event) => {
          e.preventDefault();
          void act((s) => s.addLink(project.id, title, url, base ?? project)).then(
            () => {
              setBase(null);
              setTitle('');
              setUrl('');
              setError(null);
            },
            (x: unknown) => setError(x instanceof Error ? x.message : String(x)),
          );
        },
      },
      h('input', { type: 'text', value: title, placeholder: 'Title', 'aria-label': 'Link title', maxLength: 120, onInput: (e: Event) => { setBase(base ?? project); setTitle((e.currentTarget as HTMLInputElement).value); } }),
      h('input', { type: 'url', value: url, placeholder: 'Web address', 'aria-label': 'Link address', onInput: (e: Event) => { setBase(base ?? project); setUrl((e.currentTarget as HTMLInputElement).value); } }),
      h('button', { type: 'submit', class: 'small', disabled: url.trim() === '', 'data-action': 'project-add-link' }, 'Add link'),
    ),
    error === null ? null : h('p', { class: 'fine tone-warn', role: 'alert' }, error),
  );
}

export function stockText(): string {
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
  const save = (next: ProjectSetup): void => void act((s) => s.setSetup(project.id, next, project)).catch(reportProjectError);
  const machines = machineStore.value.value;
  const materials = allMaterials.value;
  const tools = toolStore.value.value;
  const recorded = new Map(setup.tools.map(t => [t.id, t]));
  const available = tools.map(t => ({ id: t.tool.id, name: toolDisplayName(t.tool), version: t.tool.version, number: t.number }));
  const missing = setup.tools.filter(t => !available.some(a => a.id === t.id &&
    (t.version === undefined || a.version === t.version) && (t.number === undefined || a.number === t.number)));
  return h(
    'div',
    { class: 'setup-refs', 'data-project': 'setup' },
    h('span', null, 'Machine'),
    recordedChoice('Machine', setup.machine, machines.map(m => ({ id: m.id, name: m.name, version: machineRevision(m) })),
      machine => save({ ...setup, machine })),
    h('button', { type: 'button', class: 'small quiet-link', 'data-action': 'project-go-stock', onClick: () => { jobStep.value = 'stock'; onView('job'); } }, 'Stock'),
    h(
      'div',
      null,
      setup.stock === null ? h('span', { class: 'fine' }, 'Not recorded. ') : h('span', null, setup.stock.name, ' '),
      h('button', { type: 'button', class: 'small quiet-link', 'data-action': 'project-use-stock', onClick: () => save({ ...setup, stock: { id: 'setup.stock', name: stockText() }, ...(activeJob.value === null ? {} : { stockSnapshot: structuredClone(activeJob.value.setup.stock) }) }) }, setup.stock === null ? 'Use stock from Job' : 'Update from Stock'),
    ),
    h('span', null, 'Material'),
    recordedChoice('Material', setup.material, materials.map(({ material: m }) => ({ id: m.id, name: m.name, version: m.version })),
      material => save({ ...setup, material })),
    h('span', null, 'Tools'),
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
    ),
  );
}

