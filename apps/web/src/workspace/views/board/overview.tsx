/** @jsxImportSource preact */
import { useEffect, useState } from 'preact/hooks';
import { BOARD_DEFINITIONS } from '@synthetos/schema';
import { pinRequest } from '../../boardNavigation.ts';
import { coolantPinRef, pinByRef, settingsOf, v8Pins } from '../../boardFacts.ts';
import { connected, snapshotOf, type LiveView } from '../../model.ts';
import { CoolantWiringPanel } from './CoolantWiring.tsx';
import { BoardFacts } from './identity.tsx';
import { MotorFacts } from './motorCard.tsx';
import { PinCard } from './pin.tsx';
import { ConnectorStrip } from './picture/ConnectorStrip.tsx';
import { BoardPicture, axisLetter } from './picture/BoardPicture.tsx';
import { NoPicture } from './picture/NoPicture.tsx';
import { example, pictureState } from './picture/pictures.ts';

export function OverviewTab({view}: {readonly view: LiveView | null}) {
  const snapshot = view && connected(view) ? snapshotOf(view) : null;
  if (snapshot && ['OPENING','IDENTIFYING','READING'].includes(snapshot.base)) {
    return <div class="configure-grid"><div class="viewer board-canvas" role="status">Reading the board…</div></div>;
  }
  const state = snapshot ? pictureState(snapshot.classification?.dialectId ?? null, snapshot.identity ?? {}) : null;
  return <Overview key={snapshot ? [snapshot.epoch,state?.board?.id,state?.heading].join('/') : 'offline'} state={state} view={view}/>;
}

function Overview({state,view}: {state: ReturnType<typeof pictureState> | null; view: LiveView | null}) {
  const [selected,select] = useState<string | null>(null);
  const [preview,setPreview] = useState(false);
  const asked = pinRequest.value;
  useEffect(() => {
    if (asked === null) return;
    select(asked);
    pinRequest.value = null;
  }, [asked]);
  const info = selection(state, preview, selected);
  const { drawing, board } = info;
  return <div class="configure-grid">
    <div class="viewer board-canvas">
      <button type="button" class="small bp-skip" data-action="board-skip-drawing"
        onClick={()=>document.getElementById('board-details')?.focus()}>Skip to board details</button>
      {drawing ? <>
        <span class="bp-label" title={preview ? undefined : drawing.fact} tabIndex={preview ? undefined : 0}>
          {preview ? 'Example: ' : ''}{drawing.label}
        </span>
        <BoardPicture drawing={drawing} pins={v8Pins(board)} selected={selected} settings={preview ? {} : settingsOf(view)} onSelect={select}/>
      </> : state ? <NoPicture heading={state.heading} detail={state.detail!}/> :
        <NoPicture heading="No board connected" detail="The picture shows once Run knows your board." preview={()=>setPreview(true)}/>}
    </div>
    <aside class="inspector bp-details" id="board-details" aria-label="Board" tabIndex={-1}>
      <Details info={info} view={view} selected={selected} select={select} preview={preview}/>
    </aside>
  </div>;
}

function selection(state: ReturnType<typeof pictureState> | null, preview: boolean, selected: string | null) {
  const drawing = preview ? example : state?.picture;
  const board = preview ? BOARD_DEFINITIONS.find(b=>b.id===example.id) ?? null : state?.board ?? null;
  const pin = selected ? pinByRef(selected,board) : null;
  const group = drawing?.connectors.find(c=>c.id===pin?.connector);
  const printed = group?.pins.find(p=>p.ref===selected);
  const motor = group?.motor;
  return {drawing,board,pin,printed,motor,group};
}

interface DetailProps {
  info: ReturnType<typeof selection>;
  view: LiveView | null;
  selected: string | null;
  select(pin: string | null): void;
  preview: boolean;
}

function Details({info, view, selected, select, preview}: DetailProps) {
  const { board, pin, printed, group, motor } = info;
  const close = () => select(null);
  if (pin && group && printed) return <>
    <PinCard board={board} pin={pin} title={motor ? group.label : printed.name}
      axis={preview ? undefined : axisLetter(group, settingsOf(view))}
      strip={<ConnectorStrip group={group} active={pin.ref} select={select} note={pin.role === 'motor' ? pin.note : undefined}/>}
      view={preview ? null : view} example={preview} onClose={close} />
    {motor && !preview && <MotorFacts m={motor} view={view} axisKey={group.axisKey}/>}
  </>;
  // Coolant wiring belongs to the machine. No board identification is needed or implied.
  if (selected && selected === coolantPinRef()) return <section class="insp" data-pin-card={selected}>
    <button type="button" class="icon-button quiet" aria-label="Close the pin" onClick={close}>×</button>
    <CoolantWiringPanel/>
  </section>;
  return <BoardFacts view={view}/>;
}
