import { h, type ComponentChild } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../workspace/icons.ts';
import { downloadAllProjects, importAll, importOne } from './ProjectZipActions.tsx';
import type { useZipAction } from './useZipAction.ts';

export function useDisclosure() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!trigger.current?.parentElement?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  function onKeyDown(event: KeyboardEvent) {
    if (open && event.key === 'Escape') {
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }
  }
  return { open, setOpen, trigger, onKeyDown };
}

interface MenuProps {
  disabled: boolean;
  empty: boolean;
  create?(): void;
  onImported(id: string): void;
  action: ReturnType<typeof useZipAction>;
}

export function ProjectsMenu({ disabled, empty, create, onImported, action }: MenuProps): ComponentChild {
  const { open, setOpen, trigger, onKeyDown } = useDisclosure();
  const single = useRef<HTMLInputElement>(null);
  const all = useRef<HTMLInputElement>(null);
  async function download() {
    setOpen(false);
    await action.run(downloadAllProjects);
    requestAnimationFrame(() => {
      const button = trigger.current;
      if (button?.isConnected && !button.disabled && document.activeElement === document.body) button.focus();
    });
  }
  const pick = (input: HTMLInputElement | null) => {
    setOpen(false);
    trigger.current?.focus();
    input?.click();
  };
  const changed = (event: Event) => {
    const field = event.currentTarget as HTMLInputElement;
    const file = field.files?.[0];
    field.value = '';
    if (!file) return;
    if (field === single.current) void importOne(file, onImported, action);
    else void importAll(file, action);
  };
  const input = { hidden: true, type: 'file', accept: '.zip,application/zip', onChange: changed };
  if (empty) return h('div', { class: 'projects-start' },
    h('div', { class: 'panel' }, Icon('plus', 36),
      h('div', null, h('h2', null, 'Start a project'), h('p', null, 'Start empty, then add files, photos and notes.')),
      h('button', { type: 'button', class: 'primary', 'data-action': 'project-new', onClick: create, disabled: action.busy }, 'New project')),
    h('div', { class: 'panel' }, Icon('upload', 24),
      h('div', null, h('h2', null, 'Import a project'), h('p', null, 'Use the ZIP from Download project.')),
      h('button', { type: 'button', 'data-action': 'project-import', onClick: () => pick(single.current), disabled: action.busy }, 'Import project')),
    h('div', { class: 'panel' }, Icon('upload', 24),
      h('div', null, h('h2', null, 'Import all projects'), h('p', null, 'Use the ZIP from Download all projects.')),
      h('button', { type: 'button', 'data-action': 'project-import-all', onClick: () => pick(all.current), disabled: action.busy }, 'Import all projects')),
    h('input', { ...input, ref: single, 'data-project': 'zip-input' }),
    h('input', { ...input, ref: all, 'data-project': 'all-zip-input' }));
  return h('div', { class: 'projects-menu', onKeyDown },
    h('button', { type: 'button', ref: trigger, 'data-project-more': '', disabled: disabled || action.busy,
      'aria-expanded': open, onClick: () => setOpen(!open) }, 'More', Icon('chevron', 14)),
    open && h('div', { class: 'projects-options' },
      h('button', { type: 'button', 'data-action': 'project-import', onClick: () => pick(single.current) },
        'Import project', h('small', null, 'Use the ZIP from Download project.')),
      h('button', { type: 'button', 'data-action': 'project-import-all', onClick: () => pick(all.current) },
        'Import all projects', h('small', null, 'Use the ZIP from Download all projects.')),
      h('button', { type: 'button', 'data-action': 'project-download-all', disabled: empty, onClick: () => void download() }, 'Download all projects')),
    h('input', { ...input, ref: single, 'data-project': 'zip-input' }),
    h('input', { ...input, ref: all, 'data-project': 'all-zip-input' }));
}
