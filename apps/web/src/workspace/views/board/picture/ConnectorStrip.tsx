/** @jsxImportSource preact */
import { useId } from 'preact/hooks';
import type { Connector } from './types.ts';

interface Props {
  group: Connector;
  active: string;
  note?: string | undefined;
  select(ref: string): void;
}

export function ConnectorStrip({group, active, select, note}: Props) {
  const id = useId();
  return <div class="bp-strip-wrap">
    <div class="bp-strip" role="group" aria-label={group.label} data-vertical={group.vertical}>
      {group.pins.map(p => <button type="button" key={p.ref}
        aria-describedby={note ? id : undefined}
        aria-pressed={p.ref === active} onClick={e => {
          // Touch browsers do not all focus a pressed button.
          e.currentTarget.focus({preventScroll:true});
          select(p.ref);
        }}>
        {p.name}
      </button>)}
    </div>
    {group.coils && <div class="bp-coils">{group.coils.map(name => <span key={name}>{name}</span>)}</div>}
    {note && <div id={id} class="bp-explanation" role="tooltip">{note}</div>}
  </div>;
}
