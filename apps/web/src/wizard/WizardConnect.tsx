import { h, type ComponentChild } from 'preact';
import { connectionLost } from './connection.ts';
import { accountIdentity } from '../live/account.ts';
import type { WorkspaceModel } from '../workspace/model.ts';
import { ConnectNotice } from '../workspace/views/run/connect.tsx';

export const memberWithoutConnect = (): boolean => accountIdentity.value?.canConnect === false;

export function WizardConnect({ model, prompt }: { model: WorkspaceModel | null; prompt?: string }): ComponentChild {
  if (memberWithoutConnect()) return h('p', { class: 'fine', 'data-connect': 'role-required' }, 'Connecting is open to testers for now.');
  if (connectionLost(model?.live.value ?? null)) {
    const actions = model?.actions.value;
    return h('div', { 'data-connect': 'lost' },
      h('p', { class: 'wizard-line' }, 'Connection lost'),
      h('p', { class: 'wizard-line' }, 'Check the cable and the power, then press Reconnect.'),
      h('button', { type: 'button', 'data-action': 'reconnect', disabled: !actions?.reconnectLost, onClick: actions?.reconnectLost }, 'Reconnect'));
  }
  const notice = h(ConnectNotice, { model });
  return prompt === undefined ? notice : h('div', null, h('p', { class: 'wizard-line' }, prompt), notice);
}
