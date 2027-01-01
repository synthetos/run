import { useLayoutEffect } from 'preact/hooks';
import { jogContacts } from './jogContacts.ts';
import { jogWait } from '../../pressWait.ts';
import { probeControlNote, probeControlReason, probeSnapshotOf } from '../../probe/probeView.ts';
import { h, type ComponentChild } from 'preact';
import type { MotionAxis } from '../../../machine-worker/rpc.ts';
import { uiLevel } from '../../jobWorkflow.ts';
import { type WorkspaceModel } from '../../model.ts';
import { speedField, type SpeedField } from './speedField.ts';
import { JOG_FEED, JogController, jogKey, MM_PER_IN, motionUi, noZ, padKey, STEPS_IN, STEPS_MM, type JogTimers, type MotionUi } from '../../motion.ts';
import { atToolChange } from '../../toolChangeControls.ts';
import { rotaryJog } from './jogRotary.tsx';
import { jogTravelNote, refusedPress } from './jogTravelNote.ts';
import { isLive, LIVE_HOOKS, motionNote, STATIC_HOOKS, type Hooks } from './motionHooks.tsx';
import { jogLine, unsentNote } from './unsentNote.ts';
import { goWaits } from '../../zeroAgain.ts';

const PAD: readonly { readonly label: string; readonly text: string; readonly axes: Readonly<Partial<Record<MotionAxis, 1 | -1>>> | null }[] = [
  { label: 'X−, Y+', text: '↖', axes: { x: -1, y: 1 } },
  { label: 'Y+', text: 'Y+', axes: { y: 1 } },
  { label: 'X+, Y+', text: '↗', axes: { x: 1, y: 1 } },
  { label: 'X−', text: 'X−', axes: { x: -1 } },
  { label: 'Go to X0 Y0', text: '⌖', axes: null },
  { label: 'X+', text: 'X+', axes: { x: 1 } },
  { label: 'X−, Y−', text: '↙', axes: { x: -1, y: -1 } },
  { label: 'Y−', text: 'Y−', axes: { y: -1 } },
  { label: 'X+, Y−', text: '↘', axes: { x: 1, y: -1 } },
];

const realTimers: JogTimers = { setInterval: (fn, ms) => setInterval(fn, ms), clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>) };

function padLive(controller: JogController, ui: MotionUi, available: boolean, valid: boolean): boolean {
  return controller.holding || (available && (ui.busy || (ui.enabled && valid)));
}

function editing(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('input, textarea, select, [contenteditable]') !== null;
}

interface PadFace { readonly label: string; readonly text: string; readonly cls: string; readonly title: string | null }

/** One button of the pad. Without `press` it is disabled and carries no handler. */
function padButton({ label, text, cls, title }: PadFace, press: ((e: PointerEvent) => void) | null, release: () => void): ComponentChild {
  return h(
    'button',
    {
      type: 'button',
      class: cls,
      'aria-label': label,
      key: label,
      'data-machine-control': 'jog',
      ...(title === null ? {} : { title }),
      ...(press === null ? { disabled: true } : { onPointerDown: press, onPointerUp: release, onLostPointerCapture: release }),
    },
    text,
  );
}

/**
 * The jog panel (SAFETY §4.5b, H50, H51): the XY pad and Z, step sizes in mm or inches or Hold, the jog speed,
 * and keyboard jog while the panel has focus. Without a LIVE motion session every control is disabled and
 * carries no handler.
 */
function jogBody({ model, onGoToZero, inTab = false }: JogProps, hk: Hooks): ComponentChild {
  const view = model?.live.value ?? null;
  const ui = motionUi(view);
  const snapshot = view?.message?.snapshot;
  const probe = probeSnapshotOf(snapshot);
  const blocked = probeControlReason(probe, 'jog');
  const send = model?.actions.value?.motion;
  const available = send !== undefined && blocked === null;
  const enabled = ui.enabled && available;
  const [units, setUnits] = hk.state<'mm' | 'in'>('mm');
  const [stepIndex, setStepIndex] = hk.state<number | null>(2);
  const feed = speedField(hk, { ...JOG_FEED, arrowStep: 10 }, 'Jog speed must be 10 to 5000 mm/min.', 'jog-feed-error');
  const rotary = rotaryJog(hk, view);
  const z = !noZ(view);
  const [note, setNote] = hk.state<string | null>(null);
  const refused = refusedPress(hk, model, ui);
  const clearNotes = () => { setNote(null); refused.forget(); };
  const controller = hk.memo(
    () =>
      new JogController(async (c) => {
        const reason = send ? await send(c) : 'Not connected.';
        if (c.op === 'jog') setNote(refused.answer(reason));
        return reason;
      }, realTimers),
    [send],
  );
  const contacts = hk.memo(() => jogContacts(controller), [controller]);
  hk.effect(contacts.listen, [contacts]);
  // A press during a step is not taken, and says so; the note goes with the move.
  hk.effect(() => { if (!ui.busy) clearNotes(); }, [ui.busy]);
  const notTaken = (): boolean => {
    if (enabled) return false;
    if (ui.busy && !controller.holding) setNote(ui.reason);
    return true;
  };
  const steps = units === 'mm' ? STEPS_MM : STEPS_IN;
  const settings = (): { stepMm: number | null; feed: number } => ({ stepMm: stepIndex === null ? null : (steps[stepIndex] as number) * (units === 'in' ? MM_PER_IN : 1), feed: feed.value });
  // A held jog keeps its buttons live so the release always arrives (a disabled button gets no pointer-up).
  const wait = jogWait(view);
  const travel = jogTravelNote(snapshot, ui);
  const reason = () => probeControlNote(probe, 'jog') ?? travel ?? jogLine({ unsent: inTab ? unsentNote(view) : null, wait: enabled ? wait.line : null, said: note ?? refused.note });
  const live = padLive(controller, ui, available, feed.valid && wait.why === null);
  const press = (axes: Readonly<Partial<Record<MotionAxis, 1 | -1>>>) => (e: PointerEvent) => {
    if (!contacts.pointer(e) || notTaken() || !feed.valid || jogWait(model?.live.peek() ?? null).why !== null) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    clearNotes();
    const now = settings();
    controller.press(axes, { ...now, stepMm: rotary.step(axes, now.stepMm) });
  };
  const jogButton = (label: string, text: string, axes: Readonly<Partial<Record<MotionAxis, 1 | -1>>>, cls: string): ComponentChild => {
    const off = rotary.blocked(axes);
    return padButton({ label, text, cls, title: off ?? (live ? rotary.tip(axes) : null) }, live && off === null ? press(axes) : null, () => controller.release());
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    const axes = padKey(e.key, z);
    if (axes === null || !live || !document.hasFocus() || editing(e.target)) return;
    e.preventDefault();
    if (!contacts.key(e) || e.repeat || notTaken() || !feed.valid || jogWait(model?.live.peek() ?? null).why !== null) return;
    // The selected step button disables during motion. Keep focus inside the pad.
    (e.currentTarget as HTMLElement).focus({ preventScroll: true });
    clearNotes();
    controller.press(axes, settings());
  };
  const onKeyUp = (e: KeyboardEvent): void => { if (jogKey(e.key) !== null) controller.release(); };
  return h(
    'section',
    { class: 'insp sec-jog', 'aria-labelledby': 'jog-title' },
    h('header', null, h('h2', { id: 'jog-title' }, 'Jog')),
    jogPad({ z, live, ui, wait: wait.why, onKeyDown, onKeyUp, controller, enabled, goWait: goWaits(snapshot, ['x', 'y']), onGoToZero: wait.why || atToolChange(snapshot) ? undefined : onGoToZero, jogButton, steps, units, stepIndex, setStepIndex, setUnits, feed, rotaryRow: rotary.row(enabled, jogButton) }),
    feed.error,
    motionNote(reason()),
  );
}

type JogProps = { readonly model?: WorkspaceModel | null; readonly onGoToZero?: (axes: readonly MotionAxis[]) => void; /** Advanced: the panel is the open tab, so it also says that a zero was not sent. */ readonly inTab?: boolean };

function jogPad({ z, live, ui, wait, onKeyDown, onKeyUp, controller, enabled, goWait, onGoToZero, jogButton, steps, units, stepIndex, setStepIndex, setUnits, feed, rotaryRow }: { readonly z: boolean; readonly rotaryRow: ComponentChild; readonly goWait: string | null; readonly live: boolean; readonly ui: MotionUi; readonly wait: string | null; readonly onKeyDown: (e: KeyboardEvent) => void; readonly onKeyUp: (e: KeyboardEvent) => void; readonly controller: JogController; readonly enabled: boolean; readonly onGoToZero: ((axes: readonly MotionAxis[]) => void) | undefined; readonly jogButton: (label: string, text: string, axes: Readonly<Partial<Record<MotionAxis, 1 | -1>>>, cls: string) => ComponentChild; readonly steps: readonly number[]; readonly units: string; readonly stepIndex: number | null; readonly setStepIndex: (v: number | null) => void; readonly setUnits: (v: "mm" | "in") => void; readonly feed: SpeedField }): ComponentChild {
  return h(
    'div',
    {
      class: 'jog',
      'aria-disabled': enabled || live ? 'false' : 'true',
      tabindex: live ? 0 : -1,
      'data-jog': 'panel',
      'aria-label': `Jog pad. Arrow keys jog X and Y,${z ? ' Page Up and Page Down jog Z,' : ''} while this panel has focus.`,
      ...(live ? {} : { title: feed.reason ?? ui.reason ?? wait ?? undefined }),
      ...(live
        ? {
          onKeyDown,
          onKeyUp,
          // Focus leaving the panel (not moving between its own buttons) ends a held keyboard jog.
          onFocusOut: (e: FocusEvent) => {
            if (!(e.currentTarget as Element).contains(e.relatedTarget as Node | null)) controller.release();
          },
        }
        : {}),
    },
    jogPads({ z, enabled, goWait, onGoToZero, jogButton }),
    jogSteps({ steps, units, stepIndex, enabled, setStepIndex }),
    jogSettings({ units, enabled, setUnits, feed }),
    rotaryRow
  );
}

/** A board without Z: X and Y take the room of its buttons (owner, 2027-01-01). */
function jogPads({ z, enabled, goWait, onGoToZero, jogButton }: { readonly z: boolean; readonly goWait: string | null; readonly enabled: boolean; readonly onGoToZero: ((axes: readonly MotionAxis[]) => void) | undefined; readonly jogButton: (label: string, text: string, axes: Readonly<Partial<Record<MotionAxis, 1 | -1>>>, cls: string) => ComponentChild }): ComponentChild {
  return h(
    'div',
    { class: z ? 'jog-pads' : 'jog-pads no-z' },
    h(
      'div',
      { class: 'jog-pad', role: 'group', 'aria-label': 'X and Y' },
      PAD.map((p, i) => p.axes === null
        ? h('button', { type: 'button', class: 'j', 'aria-label': p.label, key: p.label, 'data-machine-control': 'zero', ...(goWait === null ? {} : { title: goWait }), ...(enabled && goWait === null && onGoToZero !== undefined ? { onClick: () => onGoToZero(['x', 'y']) } : { disabled: true }) }, p.text)
        : jogButton(p.label, p.text, p.axes, `j${i % 2 === 0 ? ' diag' : ''}`)
      )
    ),
    z && h('div', { class: 'jog-z', role: 'group', 'aria-label': 'Z' },jogButton('Z up', 'Z+', { z: 1 }, 'j'), jogButton('Z down', 'Z−', { z: -1 }, 'j'))
  );
}

function jogSteps({ steps, units, stepIndex, enabled, setStepIndex }: { readonly steps: readonly number[]; readonly units: string; readonly stepIndex: number | null; readonly enabled: boolean; readonly setStepIndex: (v: number | null) => void }): ComponentChild {
  return h(
    'div',
    { class: 'seg full', role: 'group', 'aria-label': 'Step size' },
    steps.map((v, i) => h('button', { type: 'button', key: `${units}${v}`, class: stepIndex === i ? 'selected' : undefined, 'aria-pressed': stepIndex === i ? 'true' : 'false', 'data-machine-control': 'jog', ...(enabled ? { onClick: () => setStepIndex(i) } : { disabled: true }) }, String(v))
    ),
    h('button', { type: 'button', class: stepIndex === null ? 'selected' : undefined, 'aria-pressed': stepIndex === null ? 'true' : 'false', 'data-machine-control': 'jog', title: 'Jog while the button or key is held', ...(enabled ? { onClick: () => setStepIndex(null) } : { disabled: true }) }, 'Hold')
  );
}

function jogSettings({ units, enabled, setUnits, feed }: { readonly units: string; readonly enabled: boolean; readonly setUnits: (v: "mm" | "in") => void; readonly feed: SpeedField }): ComponentChild {
  return h(
    'div',
    { class: 'jog-settings' },
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Step units' }, (['mm', 'in'] as const).map((u) => h('button', { type: 'button', key: u, class: units === u ? 'selected' : undefined, 'aria-pressed': units === u ? 'true' : 'false', 'data-machine-control': 'jog', ...(enabled ? { onClick: () => setUnits(u) } : { disabled: true }) }, u))),
    uiLevel.value.value !== 'advanced' ? null : h(
      'label',
      { class: 'jog-feed' },
      h('span', null, 'Jog speed'),
      h('input', {
        ...feed.input(enabled),
        'aria-label': 'Jog speed, mm per minute',
        'data-machine-control': 'jog',
      }),
      h('small', null, 'mm/min')
    )
  );
}

function JogLive(props: JogProps): ComponentChild {
  return jogBody(props, { ...LIVE_HOOKS, effect: useLayoutEffect });
}

export function JogSection(props: JogProps = {}): ComponentChild {
  return isLive(props.model) ? h(JogLive, props) : jogBody(props, STATIC_HOOKS);
}