import { useEffect, useState } from 'preact/hooks';
import { boardText } from '@synthetos/safety';
import type { Target } from '../../firmware/FlashViews.tsx';
import type { FlashView } from '../../machine-worker/flashService.ts';
import { connected, type LiveView, type WorkspaceModel } from '../model.ts';
import { releaseRequest } from '../boardNavigation.ts';
import { uiLevel } from '../jobWorkflow.ts';
import { shownBoard } from './firmwareBoard.ts';
import { shownFlash } from './flashCards.tsx';
import { useReleasePick } from './releasePick.ts';

function updating(flash: FlashView | null | undefined): boolean {
  return flash !== null && flash !== undefined && flash.phase !== 'done' && flash.phase !== 'failed';
}

function knownBootloader(flash: FlashView | null | undefined): boolean {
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
  return null;
}

/** The release asked for by the update offer or the setup wizard (boardNavigation.ts): kept marked while this view is open. */
function useAskedRelease(): string | null {
  const [focusRelease, setFocusRelease] = useState<string | null>(null);
  const asked = releaseRequest.value;
  useEffect(() => {
    if (asked === null) return;
    setFocusRelease(asked);
    releaseRequest.value = null;
  }, [asked]);
  return focusRelease;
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

export function useFirmwareUpdate(view: LiveView | null, actions: WorkspaceModel['actions']['value']) {
  const hub = view?.firmware ?? null;
  const [target, setTarget] = useState<Target | null>(null);
  const [chooseHardware, setChooseHardware] = useState(false);
  const [hardwareChoice, setHardwareChoice] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const board = boardState(view);
  const { m, s, blocked, running } = board;
  const advanced = uiLevel.value.value === 'advanced';
  const focusRelease = useAskedRelease();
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
  const fetching = download !== null && (download.phase === 'fetching' || download.phase === 'checking');
  const { pick, pickLocal } = useReleasePick({ actions, hub, setMsg, setTarget, blocked, running, fetching });
  return {
    ...board, view, actions, hub, target, setTarget, chooseHardware, setChooseHardware, hardwareChoice, setHardwareChoice,
    msg, setMsg, advanced, focusRelease, trusted, old, start, download, fetching, pick, pickLocal,
  };
}

export type FirmwareUpdate = ReturnType<typeof useFirmwareUpdate>;
