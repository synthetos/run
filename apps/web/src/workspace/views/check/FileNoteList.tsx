/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks';
import { goToSourceLine } from '../../analysisState.ts';
import { noteText, type checkNotes } from './fileNotes.ts';

type Notes = ReturnType<typeof checkNotes>;
const priority = {machine:0, tool:1, zero:2, saved:2};

export function FileNoteList({notes}: {notes:Notes}) {
  const ordered = [...notes].sort((a,b)=>priority[a.kind]-priority[b.kind] || a.line-b.line);
  const [open,setOpen] = useState(false);
  const root = useRef<HTMLLIElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  useEffect(()=>{
    if (!open) return;
    const events = new AbortController();
    const {signal} = events;
    document.addEventListener('pointerdown',event=>{
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    },{signal});
    document.addEventListener('keydown',event=>{
      if (event.key==='Escape') close();
    },{signal});
    return ()=>events.abort();
  },[open]);
  return <li ref={root} class="check-notes" data-open={open}>
    {ordered.length>1 && <button type="button" class="link check-note-toggle" ref={trigger}
      aria-expanded={open} onClick={()=>setOpen(!open)}>{noteText(ordered[0]!)} · {ordered.length-1} more</button>}
    <div class="check-note-list">
      {ordered.map(note=><button type="button" key={note.kind} class="link" data-file-note={note.kind}
        onClick={()=>{if (open) close();goToSourceLine(note.line);}}>{noteText(note)}</button>)}
      {open && <button type="button" class="check-note-close" aria-label="Close" onClick={close}>×</button>}
    </div>
  </li>;
}
