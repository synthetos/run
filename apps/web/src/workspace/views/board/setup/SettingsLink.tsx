/** @jsxImportSource preact */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { AllSettings, pickSettingsGroup } from '../../../settings/AllSettings.tsx';
import { SetupFoot } from './SetupFoot.tsx';
import type { Editor } from './editor.ts';
import type { Part } from './types.ts';

function groupFor(editor: Editor, part?: Part) {
  const axis = part?.kind === 'motor'
    ? editor.board.axes.find(a => a.value === editor.values[part.item.keys.axis])?.name
    : part?.kind === 'switch' || part?.kind === 'probe' ? part.item.axis : undefined;
  if (axis) return { group: 'axis-' + axis.toLowerCase(), label: 'All ' + axis + ' settings' };
  const output = part?.kind === 'coolant' || part?.kind === 'spindle';
  return { group: output ? 'spindle-coolant' : 'system', label: 'All settings' };
}

/** Keep the chosen part and its open tab mounted during the visit. */
export function useSettingsVisit(editor: Editor, part?: Part) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (open) button.current?.focus(); }, [open]);
  const link = useRef<HTMLAnchorElement>(null);
  const { group, label } = groupFor(editor, part);
  function back() {
    setOpen(false);
    requestAnimationFrame(() => link.current?.focus());
  }
  return {
    open,
    link: <a ref={link} class="bs-all" href="#setup-settings" onClick={e => {
      e.preventDefault();
      pickSettingsGroup(group);
      setOpen(true);
    }}>{label} <span aria-hidden="true">›</span></a>,
    table: open && <div id="setup-settings" class="bs-table scroll-region settings-tab" tabIndex={0}>
      <button type="button" class="small bs-back" onClick={back} ref={button}>
        <span aria-hidden="true">‹</span> Back to Setup
      </button>
      <AllSettings view={editor.view} pagePerSetting/>
      <SetupFoot view={editor.view}/>
    </div>,
  };
}
