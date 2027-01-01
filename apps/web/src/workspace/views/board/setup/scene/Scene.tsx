/** @jsxImportSource preact */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { startBoard, type BoardScene } from '../../picture/startBoard.ts';
import { project, terminals } from '../../picture/scene3d.ts';
import { pendingPlan } from '../../../../settings/pending.ts';
import { selectedMachine } from '../../../../library.ts';
import { freePlaces, items, partners } from '../parts.ts';
import { type StageProps } from '../Stage.tsx';
import { Outline, Terminal } from './Outline.tsx';
import { portraits } from './portraits.ts';
import { shapes } from './shapes.ts';
import { watchDrag } from './drag.ts';
import { assemble, type Drag } from './assembly.ts';
import { dragView, floor, nearest, room, setupView, type Kind, type Place } from './places.ts';

function inputKind(id: string) {
  return id === 'switch' || id === 'probe' ? id : 'motor';
}

function connected({ editor: { board, values }, id }: StageProps) {
  const coolant = selectedMachine.value?.coolant;
  return items(board, values, { fresh: id, coolant: !!coolant && coolant !== 'none' });
}

export function Scene(props: StageProps & { ready: () => void; fail: () => void }) {
  const { editor, id, place } = props;
  const { board, picture, values } = editor;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<BoardScene | null>(null);
  const [size, resize] = useState({ width: 1, height: 1 });
  const [drag, setDrag] = useState<Drag>();
  const parts = connected(props);
  const focus = parts.find((p) => p.item.id === id)?.item;
  const terminal = drag
    ? drag.over
    : parts.find((p) => p.item.id === id && (p.kind === 'switch' || p.kind === 'coolant'))?.item;
  const view = drag ? dragView(size.width, size.height, drag.kind) : setupView(size.width, size.height, focus);
  const kind = drag?.kind ?? inputKind(id);
  const free = freePlaces(board, values, kind);
  const move = useRef(handle);
  move.current = handle;
  function handle(k: Kind, x: number, y: number, drop: boolean) {
    const rect = canvas.current!.getBoundingClientRect();
    const projection = dragView(rect.width, rect.height, k);
    const pixel = [x - rect.left, y - rect.top] as const;
    const point = room(projection, ...pixel);
    const hit = document.elementFromPoint(x, y);
    const inside = canvas.current!.parentElement!.contains(hit);
    const named = hit?.closest<HTMLElement>('[data-free=true] b')?.parentElement?.dataset.place;
    const available = freePlaces(board, values, k);
    const over = inside ? available.find((item) => item.id === named) ?? nearest(k, available, point) : undefined;
    if (drop) {
      if (over) place(k, over.id);
      return;
    }
    // Hit test on the table, but centre the raised part on the same screen pixel.
    const half = shapes[k].height * shapes[k].scale / 2;
    const [u, h, z] = room(projection, ...pixel, 18 + half);
    setDrag({ kind: k, at: [u, h - half, z], over });
  }
  useEffect(
    () =>
      startBoard(canvas.current!, picture, {
        fail: props.fail,
        resize,
        ready: (renderer) => {
          props.icons(portraits(canvas.current!, renderer));
          setScene(renderer);
        },
      }),
    [picture],
  );
  useEffect(() => {
    if (!scene) return;
    props.ready();
    return watchDrag(
      canvas.current!.closest('.bs-grid')!,
      (...args) => move.current(...args),
      () => setDrag(undefined),
      props.busy,
    );
  }, [scene]);
  const key = parts.map((p) => p.kind + p.item.id).join(',');
  useLayoutEffect(() => {
    scene?.draw(view, assemble(picture, parts, drag));
  }, [scene, size, key, focus?.id, drag]);
  return (
    <div class="bs-room" data-drag={!!drag} data-open={!!drag || !!id} data-focus={!!focus}>
      {free.map((item) => (
        <Outline key={'slot-' + item.id} {...{ item, kind, view }} active={drag?.over?.id === item.id} />
      ))}
      <canvas ref={canvas} aria-hidden="true" />
      {terminal && <Terminal {...{view,picture}} item={terminal}/>}
      <Labels {...{ props, view, kind, free, parts, drag }} />
      {drag?.over && <strong class="bs-target">{drag.over.name}</strong>}
      <Coils editor={editor} view={view} />
    </div>
  );
}

function Coils({ editor, view }: { editor: StageProps['editor']; view: ReturnType<typeof setupView> }) {
  const [tip, setTip] = useState('');
  const { board, picture } = editor;
  const pins = terminals(picture);
  return (
    <>
      {board.motors.map((m) => {
        const row = pins.filter((p) => p.group === m.connector);
        if (!row.length) return null;
        const [left, top] = project(view, row[0]!.at);
        const [end] = project(view, row[row.length - 1]!.at);
        return (
          <button
            type="button"
            key={m.id}
            class="bs-coil"
            style={{ left: (left + end) / 2 + 'px', top: top + 'px' }}
            onClick={() => setTip(tip === m.id ? '' : m.id)}
            onBlur={() => setTip('')}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setTip('');
            }}
            aria-expanded={tip === m.id}
            aria-label={m.name + ' terminals'}
          >
            <span role="tooltip">{picture.motorNote}</span>
          </button>
        );
      })}
    </>
  );
}

// Project the full height of a placed part, including at phone zoom.
function partFrame(view: ReturnType<typeof setupView>, x: number, z: number, kind: Kind) {
  if (kind !== 'motor' && kind !== 'coolant') return {};
  const shape = shapes[kind];
  const r = shape.halfWidth * shape.scale;
  const pad = kind === 'coolant' ? 4 : 0;
  const [left, bottom] = project(view, [x - r, floor, z + r]);
  const [right] = project(view, [x + r, floor, z + r]);
  const [, top] = project(view, [x, floor + shape.height * shape.scale, z - r]);
  return {
    left: (left + right) / 2 + 'px',
    top: bottom + pad + 'px',
    width: right - left + 2 * pad + 'px',
    height: bottom - top + 2 * pad + 'px',
    transform: 'translate(-50%,-100%)',
  };
}

function Labels({
  props,
  view,
  kind,
  free,
  parts,
  drag,
}: {
  props: StageProps;
  view: ReturnType<typeof setupView>;
  kind: Kind;
  free: Place[];
  parts: ReturnType<typeof connected>;
  drag: Drag | undefined;
}) {
  const { editor, id, motor, choose, select, place } = props;
  const { board, values } = editor;
  const plan = pendingPlan(editor.view);
  const conflicts = new Set(plan && !plan.ok ? plan.refused.map((issue) => issue.key) : []);
  const shared = motor ? partners(board, values, motor) : [];
  // Only spread labels in the overview. While dragging each name is a drop target.
  const offset = new Map<string, number>();
  function button(k: Kind, item: Place, empty: boolean) {
    const [x, z] = item.spot;
    const isMotor = 'connector' in item;
    const axis = isMotor && board.axes.find((a) => a.value === values[item.keys.axis]);
    const [left, top] = project(view, [x, floor, z]);
    const partner = isMotor && shared.some((m) => m.id === item.id);
    const frame = empty ? {} : partFrame(view, x, z, k);
    const refused = 'key' in item && board.inputs.some((i) => i.axis === item.axis && conflicts.has(i.key));
    return (
      <button
        type="button"
        key={item.id}
        data-place={item.id}
        data-kind={k}
        data-free={empty}
        data-over={drag?.over?.id === item.id}
        data-refused={refused}
        title={item.name}
        aria-label={item.name}
        aria-pressed={id === item.id}
        data-partner={partner}
        style={{ left: left + 'px', top: top + 'px', ...frame }}
        onClick={() => (empty ? place(k, item.id) : isMotor ? choose(item) : select(item.id))}
      >
        {empty && !drag && '＋'}
        <b style={{marginLeft: (offset.get(item.id) ?? 0) + "px"}} data-short={empty && isMotor ? item.connector : undefined}>{!empty && axis ? <strong>{axis.name}</strong> : item.name}</b>
      </button>
    );
  }
  const buttons = [
    ...parts.map(p => ({kind:p.kind,item:p.item,empty:false})),
    ...free.filter(p=>!parts.some(q=>q.item===p)).map(item=>({kind,item,empty:true})),
  ];
  buttons.sort((a,b)=>a.item.spot[0]-b.item.spot[0]);
  let right = Infinity;
  for (const {item,kind} of drag ? [] : [...buttons].reverse()) {
    if (kind !== 'switch' && kind !== 'probe') continue;
    const [x,z] = item.spot;
    const [left] = project(view,[x,floor,z]);
    const label = Math.min(right - (view.width < 480 ? 21 : 26),left);
    offset.set(item.id,label-left);
    right = label;
  }
  return <>{buttons.map(p=>button(p.kind,p.item,p.empty))}</>;
}
