import { useEffect, useState } from 'preact/hooks';
import { flashWorkRefusal } from '../../firmware/flashWork.ts';
import { boardText } from '@synthetos/safety';
import type { Target } from '../../firmware/FlashViews.tsx';
import type { FlashView } from '../../machine-worker/flashService.ts';
import { connected, type FirmwareDownload, type LiveView, type WorkspaceModel } from '../model.ts';
import { boardTab, releaseRequest } from '../boardNavigation.ts';
import { uiLevel } from '../jobWorkflow.ts';
import { shownBoard } from './firmwareBoard.ts';
import { shownFlash } from './flashCards.tsx';
import { useReleasePick } from './releasePick.ts';

function updating(flash: FlashView | null | undefined): boolean {
  return flash !== null && flash !== undefined && flash.phase !== 'done' && flash.phase !== 'failed';
}

export function knownBootloader(flash: FlashView | null | undefined): boolean {
  return flash?.bootloader !== undefined && flash.board?.hv !== null && flash.board?.hv !== undefined;
}

/** Why flashing is not possible right now, or null. */
export function flashBlocked(view: LiveView | null): string | null {
  const m = view?.message ?? null;
  if (view === null || m === null) return 'Connect a board first.';
  if (m.flasher !== true) return 'Firmware updates are not available on this site.';
  if (updating(m.flash)) return 'An update is in progress.';
  if (knownBootloader(m.flash)) return null;
  if (!connected(view)) return 'Connect the board first.';
  const s = m.snapshot;
  if (s.classification === null) return 'Wait until the board is identified.';
  if (s.classification.dialectId === null) return 'This board was not identified as a TinyG. Use recovery if it has no working firmware.';
  return flashWorkRefusal(s, m.flasher);
}

/** Drop confirmations immediately, including downloads that finish after a move starts. */
export function useFlashTarget(blocked: string | null) {
  const [chosen, setTarget] = useState<Target | null>(null);
  useEffect(() => {
    if (blocked !== null && chosen !== null) setTarget(null);
  }, [blocked, chosen]);
  return { target: blocked === null ? chosen : null, setTarget };
}

/** The release asked for by the update offer or the setup wizard (boardNavigation.ts): kept marked while this view is open. */
function useAskedRelease(boardId: string | null): string | null {
  const [focus, setFocus] = useState<{ boardId: string | null; file: string } | null>(null);
  const asked = releaseRequest.value;
  useEffect(() => {
    if (asked === null) {
      setFocus(previous => previous?.boardId === boardId ? previous : null);
      return;
    }
    setFocus({ boardId, file: asked });
    releaseRequest.value = null;
  }, [asked, boardId]);
  return focus?.boardId === boardId ? focus.file : null;
}

function boardState(view: LiveView | null) {
  const m = view?.message ?? null;
  const s = m?.snapshot ?? null;
  const on = view !== null && connected(view);
  const id = s?.identity ?? null;
  const blocked = flashBlocked(view);
  const flash = shownFlash(m?.flash);
  // During an update the session is closed: the board as last read, from the flash view (firmwareBoard.ts).
  const shown = shownBoard(on, id, flash, boardText);
  const running = updating(flash);
  return { m, s, on, id, blocked, flash, shown, running };
}

function useCatalogRetry(actions: WorkspaceModel['actions']['value']) {
  const retry = actions?.firmware?.retryCatalog;
  // Board panes stay mounted while hidden. Retry on entry, never on a snapshot.
  const visible = boardTab.value === 'firmware';
  useEffect(() => { if (visible) void retry?.(); }, [visible, retry]);
}

function progressFile(hub: LiveView['firmware'] | null, flash: FlashView | null) {
  if (flash?.source !== 'release' || !hub?.releases.ok) return undefined;
  const board = hub.releases.list.boards.find(b => b.hv === flash.board?.hv);
  return board?.releases.find(r => r.sha256 === flash.target.sha256 && r.fb === flash.target.fb)?.file;
}

function usePrintedVersion(flash: FlashView | null) {
  const [chooseHardware, setChooseHardware] = useState(false);
  const [hardwareChoice, setHardwareChoice] = useState('');
  useEffect(() => {
    setChooseHardware(false);
    setHardwareChoice('');
  }, [flash?.id]);
  return { chooseHardware, setChooseHardware, hardwareChoice, setHardwareChoice };
}

function fetchingRelease(download: FirmwareDownload | null): boolean {
  return download !== null && (download.phase === 'fetching' || download.phase === 'checking');
}

export function useFirmwareUpdate(view: LiveView | null, actions: WorkspaceModel['actions']['value']) {
  const hub = view?.firmware ?? null;
  useCatalogRetry(actions);
  const [msg, setMsg] = useState<string | null>(null);
  const { m, s, shown, on, id, blocked, running, flash } = boardState(view);
  const { chooseHardware, setChooseHardware, hardwareChoice, setHardwareChoice } = usePrintedVersion(flash);
  const { target, setTarget } = useFlashTarget(blocked);
  const flasher = m?.flasher === true;
  const advanced = uiLevel.value.value === 'advanced';
  const focusRelease = useAskedRelease(shown.id);
  const trusted = s?.classification?.approvalSource === 'trusted';
  const old = m?.oldFirmware ?? null;
  const start = (): void => {
    const t = target;
    const fw = actions?.firmware;
    setTarget(null);
    if (t === null || fw === undefined) return;
    const run = t.kind === 'release' ? fw.updateRelease(t.image) : t.kind === 'backup' ? fw.putBack(t.id) : fw.flashCustom(t.name, t.text);
    void run.then(setMsg);
  };
  const download = hub?.download ?? null;
  const fetching = fetchingRelease(download);
  const { pick, pickLocal, retry } = useReleasePick({ hv: shown.hv, actions, hub, setMsg, setTarget, blocked, running, fetching });
  return {
    confirmation: { target, setTarget, start },
    board: { shown, trusted, on, id, old, install: knownBootloader(flash) },
    releases: { hub, shown, advanced, focusRelease, blocked, running, fetching, enabled: actions?.firmware !== undefined, pick, pickLocal, rejectLocal: (message?: string) => setMsg(message ?? "Run can't match this to a release, so it can't be put back.") },
    inspector: {
      download, retry, hub, mark: m?.flash ?? null,
      progress: { flash, running, advanced, file: progressFile(hub, flash), cancel: () => void actions?.firmware?.cancel().then(setMsg) },
      bootloader: {
        flash, flasher, setChooseHardware: (choose: boolean) => {
          setHardwareChoice('');
          setChooseHardware(choose);
        },
        startFirmware: () => void actions?.firmware?.startFirmware().then(setMsg),
      },
      hardware: {
        chooseHardware, hardwareChoice, setHardwareChoice, hub,
        confirm: () => void actions?.firmware?.bootloaderHardware(Number(hardwareChoice)).then(message => {
          setMsg(message);
          if (message === null) setChooseHardware(false);
        }),
      },
      plan: { target, running, flash, flasher, blocked },
      feedback: { msg, setMsg },
    },
  };
}

type Update = ReturnType<typeof useFirmwareUpdate>;
export type BoardSummary = Update['board'];
export type InspectorPanels = Update['inspector'];
export type BootloaderControls = InspectorPanels['bootloader'];
export type HardwarePicker = InspectorPanels['hardware'];
export type UpdatePlan = InspectorPanels['plan'];
