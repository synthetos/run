/**
 * Start sends the job once the screen is kept awake (SAFETY §4.3). A press while that request is still running waits
 * for its answer, for a short time. Everything Start needs is judged again just before sending, and anything that
 * stops the machine, changes the plan or leaves the step ends the wait without a start.
 */
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { canStartAwake, screenLock, WAKE_REFUSAL } from '../../machine-worker/wakeLock.ts';
import { loadBreakpoints } from '../../preview/gcodeList.ts';
import { jobStep, jobViewShown } from '../jobWorkflow.ts';
import { startReads } from '../pressWait.ts';
import { switchHomed } from '../switchEvidence.ts';
import { captureRun } from './reviewedRun.ts';
import type { PanelState } from './runPanelState.ts';
import { toolInConfirm } from './toolIn.ts';

/** How long Start waits for the screen lock. */
export const LOCK_WAIT_MS = 2000;

interface Wait {
  /** What was reviewed when Start was pressed. */
  readonly plan: string;
  /** The travel finding that was answered, or null. */
  readonly travel: string | null;
  /** The worker's count of stops at the press. The worker refuses the start when it has gone up since. */
  readonly stops: number | undefined;
  /** The request was answered, or the time is up. */
  readonly over: boolean;
}

function planOf({ fingerprint, job, s, view }: PanelState): string {
  return JSON.stringify([fingerprint, job?.id, job?.phase, s?.epoch, view?.message?.stops]);
}

function refuse({ setStarting, setModal }: PanelState): void {
  void screenLock.arm();
  setStarting(false);
  setModal({ refused: WAKE_REFUSAL });
}

function send(panel: PanelState, travel: string | null, stops?: number): void {
  const { send: post, setModal, key, ready, setSent, setStarting, s, ticked, zeroDone, startsSpindle } = panel;
  if (post === undefined) return;
  screenLock.running(true);
  setModal(null);
  const breakpoints = key === null ? [] : [...loadBreakpoints(key)];
  const pastUnhomed = ready.travelAsk?.kind === 'past' && travel !== null;
  if (panel.model) captureRun(panel.model, panel.tools, panel.machine);
  setSent({ travel });
  setStarting(true);
  // A refusal now (the session's decision) or later (the start failed before the first line) is a modal, not text
  // in a card: a plain title, the reason in a sentence, and OK.
  void post({ op: 'start', breakpoints, confirm: { unhomed: switchHomed(s) || pastUnhomed || (ticked && ready.tick.includes('unhomed')), workZero: zeroDone, spindle: !startsSpindle || ticked, travel, ...toolInConfirm(ready.toolIn, ticked, s, panel.job) },
    ...(stops === undefined ? {} : { stops }) }).then((refusal) => {
    if (refusal !== null) {
      screenLock.refused();
      setSent(null);
      setStarting(false);
      setModal({ refused: refusal });
    }
  }).catch(() => {
    screenLock.running(false);
    setSent(null);
    setStarting(false);
    setModal({ refused: 'The worker could not complete the request.' });
  });
}

/** Ends the wait: at once when anything that Start needs has changed, else with the answer of the request. */
function settle(panel: PanelState, wait: Wait, here: boolean, setWait: (wait: null) => void): void {
  const answered = (panel.ready.travelAsk?.text ?? null) === wait.travel;
  const holds = here && !document.hidden && panel.eligible && answered && planOf(panel) === wait.plan;
  if (holds && !wait.over) return;
  setWait(null);
  if (!holds) panel.setStarting(false);
  else if (canStartAwake()) send(panel, wait.travel, wait.stops);
  else refuse(panel);
}

/**
 * The check at Start can find a travel the page had not asked about: a jog since the file was checked moves where the
 * job starts. The start has then ended with nothing sent, and the question is asked with the new finding. Only a new
 * press starts the job.
 *
 * A failed start ends a job, and after a job the board's work zero is unknown until it is read again. The question
 * names that zero, so it waits for the read. When the read gets no answer or the connection ends, it is not asked, and
 * the card says that the job did not start.
 */
function useAskAgain({ model, sent, setSent, starting, job, ready, modal, setModal, s, board }: PanelState, here: boolean): void {
  const reads = startReads(s);
  const reading = reads === 'read' || reads === 'setup';
  // While the question stands, the job card behind it does not say yet that the job did not start (JobStatusCard.ts).
  useLayoutEffect(() => {
    if (!model) return;
    model.startAsking.value = sent !== null || modal === 'again';
    return () => { model.startAsking.value = false; };
  }, [model, sent, modal]);
  useEffect(() => {
    if (!sent || starting || job?.phase === 'checking') return;
    const found = ready.travelAsk;
    const ask = job?.phase === 'failed' && found !== null && found.text !== sent.travel && here && !s?.overlays.length;
    if (ask && reading) return;
    setSent(null);
    if (ask && board !== null) setModal('again');
  }, [sent, starting, job?.phase, reading, here, s?.overlays.length]);
}

/** The Run step's Start: one press sends at most one job. `travel`: the travel finding that was answered, or null. */
export function useStartJob(panel: PanelState): (travel: string | null) => void {
  const [wait, setWait] = useState<Wait | null>(null);
  // The panel stays mounted, hidden, on the other steps and views.
  const here = jobStep.value === 'run' && jobViewShown.value;
  useAskAgain(panel, here);
  useLayoutEffect(() => { if (wait) settle(panel, wait, here, setWait); });
  useLayoutEffect(() => {
    if (!wait) return;
    const hidden = () => {
      if (!document.hidden) return;
      setWait(null);
      panel.setStarting(false);
    };
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, [wait === null]);
  return (travel) => {
    if (panel.send === undefined || panel.job === null || panel.startLock.current) return;
    if (canStartAwake()) return send(panel, travel);
    const request = screenLock.requesting;
    if (request === null) return refuse(panel);
    const pressed: Wait = { plan: planOf(panel), travel, stops: panel.view?.message?.stops, over: false };
    panel.setModal(null);
    panel.setStarting(true);
    setWait(pressed);
    const over = () => setWait(now => (now === pressed ? { ...pressed, over: true } : now));
    const timer = setTimeout(over, LOCK_WAIT_MS);
    void request.then(() => { clearTimeout(timer); over(); });
  };
}
