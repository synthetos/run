/**
 * The card at the top of the Position panel while the machine controls are blocked (controlBlock.ts): why, in short
 * sentences, and the action that clears it as buttons. Each button opens an existing flow: the Firmware tab (the
 * flasher, and the trusted-build offer with C38), the settings compare, the machines list, Clear alarm, or
 * Disconnect. UNKNOWN keeps its own exits (homing.ts UnknownExits), drawn in the same place.
 */
import { h, type ComponentChild } from 'preact';
import { boardTab, openFirmwareUpdate, viewRequest } from './boardNavigation.ts';
import { goToUpdate } from './updateStart.ts';
import { NotesPill } from './notes/NotesPill.tsx';
import { usePublishNotes } from './notes/usePublishNotes.ts';
import { controlBlock, type BlockActionId, type ControlBlock } from './controlBlock.ts';
import type { WorkspaceModel } from './model.ts';
import { observingElsewhere } from './tabControl.ts';
import { ContextHelp } from '../shell/ContextHelp.tsx';
import { trustOffered } from './trustOffer.ts';
import { askUnknownAgain } from './unknownModal.ts';

/** The block that holds for this page now, or null (controlBlock.ts with this page's tab role and trust offer). */
export function currentBlock(model: WorkspaceModel | null | undefined): ControlBlock | null {
  const view = model?.live.value ?? null;
  return controlBlock(view, { observing: observingElsewhere.value, trustOffered: trustOffered(view, view?.firmware ?? null) });
}

/**
 * Does what a block's button says (shared with the Run step's list): opens the Firmware tab, the settings compare or
 * the machines list, or disconnects.
 */
export function blockAction(id: BlockActionId, model: WorkspaceModel | null): void {
  switch (id) {
    case 'trust':
      openFirmwareUpdate();
      viewRequest.value = 'board';
      return;
    case 'update':
      // Owner 169: straight to the recommended release's flow (C6) when it can start, else the Update page.
      goToUpdate(model?.live.value ?? null);
      return;
    case 'review':
      boardTab.value = 'settings';
      viewRequest.value = 'board';
      return;
    case 'machines':
      viewRequest.value = 'machines';
      return;
    default:
      sessionAction(id, model);
  }
}

function sessionAction(id: 'ack-fault' | 'clear-alarm' | 'disconnect' | 'reconnect', model: WorkspaceModel | null) {
  const actions = model?.actions.value;
  switch (id) {
    case 'ack-fault':
      // Later deferred the earlier check, not the new check after fault verification.
      askUnknownAgain(model);
      void actions?.ackFault?.();
      return;
    case 'reconnect':
      actions?.reconnectLost?.();
      return;
    case 'clear-alarm':
      void actions?.motion?.({ op: 'clearAlarm' });
      return;
    default:
      actions?.disconnect();
      return;
  }
}

export function ControlBlockCard({ block, model }: { readonly block: ControlBlock; readonly model: WorkspaceModel | null }): ComponentChild {
  const actions = model?.actions.value ?? null;
  const detail = block.detail ?? null;
  usePublishNotes('control-block', detail === null ? [] : [{ id: `block-${block.kind}`, topic: 'Connection', title: 'What the board said.', body: 'Run’s own words about this board, for help.', detail, link: { kind: 'board', tab: 'overview', label: 'Board' }, tone: 'info' }]);
  // A button that needs the LIVE actions (Clear alarm, Disconnect) is left out without them, never shown dead.
  const usable = block.actions.filter(a => a.id !== 'reconnect' || !!actions?.reconnectLost).filter((a) => (a.id === 'ack-fault' ? actions?.ackFault !== undefined : a.id === 'clear-alarm' ? actions?.motion !== undefined : a.id === 'disconnect' ? actions !== null : true));
  return h(
    'div',
    { class: 'control-block', 'data-region': 'control-block', 'data-block': block.kind, ...(block.reason === undefined ? {} : { 'data-reason': block.reason }), role: 'status' },
    h('p', null, h('strong', null, block.title), ...block.lines.map((l) => ` ${l}`), block.help === undefined ? null : h(ContextHelp, { id: `block-help-${block.kind}`, label: 'Why Run reads this board only', end: true }, block.help)),
    // The session's own words are a note (Notes tab), for whoever reads the log or asks for help.
    usable.length === 0
      ? null
      : h(
          'div',
          { class: 'control-block-actions' },
          usable.map((a) => h('button', { type: 'button', key: a.id, class: a.primary === true ? 'small primary' : 'small', 'data-action': `block-${a.id}`, ...(a.id === 'clear-alarm' ? { 'data-machine-control': 'clear-alarm' } : {}), onClick: () => blockAction(a.id, model) }, a.label)),
          detail === null ? null : h(NotesPill, { topic: 'Connection' }),
        ),
  );
}
