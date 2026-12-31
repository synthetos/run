/** Project descriptions and links. */
import { usePendingEdit } from './pendingEdit.ts';
import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { Icon } from '../workspace/icons.ts';
import { hostOf, safeExternalLink } from '../workspace/library.ts';
import { Dismissable } from '../workspace/notes/Dismissable.tsx';
import { reportProjectError, withProjects as act } from './browserStore.ts';
import { descriptionDrafts, rememberDescription } from './descriptionDrafts.ts';
import { Description } from './description.tsx';
import { DescriptionError } from './descriptionError.ts';
import { type Project } from './store.ts';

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
  if (!editing && project.description.trim()) {
    return h(
      'div',
      null,
      h(Description, { text: project.description }),
      h('button', { type: 'button', class: 'small quiet-link', 'data-action': 'project-edit-description', onClick: begin }, Icon('edit', 13), 'Edit'),
    );
  }
  return h(
    'div',
    { class: 'description-edit' },
    h('label', { class: 'sr-only', for: 'project-description' }, 'Description'),
    h('textarea', { id: 'project-description', placeholder: 'Add notes about this project.', value: editing ? text : project.description, disabled: saving, rows: 7, 'data-project': 'description-input', onInput: (e: Event) => {
      const value = (e.currentTarget as HTMLTextAreaElement).value;
      if (!editing) { setOriginal(project); setEditing(true); }
      setText(value);
      rememberDescription(editing ? original : project, value);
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
          disabled: saving || !editing || text === original.description,
          onClick: () => void save(),
        },
        'Save description',
      ),
      editing && (original.description || text) ? h(
        'button',
        {
          type: 'button',
          class: 'small',
          'data-action': 'project-cancel-description', disabled: saving,
          onClick: () => {
            rememberDescription(original, original.description);
            setText(project.description);
            setError(null);
            setEditing(false);
          },
        },
        'Cancel',
      ) : null,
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

