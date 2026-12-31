/** Board → Firmware's own release card on the open page: the offer or "up to date", with Other versions folded. */
import { h, type ComponentChild } from 'preact';
import type { FirmwareRelease } from '@synthetos/protocol';
import { boardText } from '@synthetos/safety';
import { backupBlocked } from '../live/backup.ts';
import { UpdateCard } from '../workspace/views/firmware/UpdateCard.tsx';
import { downloadLine } from '../workspace/views/firmware/DownloadLine.tsx';
import { identifyBlocked, knownBootloader, shownBoard } from '../workspace/views/firmwareBoard.ts';
import type { BoardSummary } from '../workspace/views/firmwareUpdate.ts';
import type { Choices } from '../workspace/views/firmware/OtherVersions.tsx';
import type { UpdateView } from './updateView.ts';

export interface Picks {
  readonly selecting: boolean;
  readonly pick: (release: FirmwareRelease) => void;
  readonly pickLocal: (release: FirmwareRelease, text: string) => void;
  readonly rejectLocal: (message?: string) => void;
}

function board(view: UpdateView): BoardSummary {
  const m = view.state.message;
  const id = view.id ?? null;
  return {
    shown: shownBoard(view.connected, id, view.flash ?? null, boardText),
    trusted: m?.snapshot.classification?.approvalSource === 'trusted',
    on: view.connected, id, old: m?.oldFirmware ?? null, install: knownBootloader(view.flash),
  };
}

/** The tab's reasons, in its order: identified, a complete backup possible, nothing running. */
function blocked(view: UpdateView): string | null {
  const s = view.state.message?.snapshot ?? null;
  if (view.bootloader) return null;
  return backupBlocked(s) ?? identifyBlocked(s?.classification ?? null) ?? view.workRefusal;
}

function choices(view: UpdateView, shown: BoardSummary['shown'], picks: Picks): Choices {
  const download = view.hub?.download ?? null;
  const fetching = picks.selecting || download?.phase === 'fetching' || download?.phase === 'checking';
  return { hub: view.hub, shown, advanced: false, focusRelease: null, blocked: blocked(view), running: view.busy, fetching,
    enabled: (view.controller?.hub ?? null) !== null, pick: picks.pick, pickLocal: picks.pickLocal, rejectLocal: picks.rejectLocal };
}

export function releaseCard(view: UpdateView, picks: Picks): ComponentChild {
  const summary = board(view);
  const firmware = view.controller?.hub?.actions;
  const actions = { connect: () => void view.controller?.connect(), ...(firmware ? { firmware } : {}) };
  const download = view.hub?.download ?? null;
  return h('div', { 'data-step': 'release' },
    h(UpdateCard, { board: summary, releases: choices(view, summary.shown, picks), actions, view: null, versions: true }),
    download && download.phase !== 'ready' ? downloadLine(download, null) : null);
}
