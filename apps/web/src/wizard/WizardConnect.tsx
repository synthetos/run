import { h, type ComponentChild } from 'preact';
import { accountIdentity } from '../live/account.ts';
import type { WorkspaceModel } from '../workspace/model.ts';
import { ConnectNotice } from '../workspace/views/run/connect.tsx';

export const memberWithoutConnect = (): boolean => accountIdentity.value?.canConnect === false;

export function WizardConnect({ model, prompt }: { model: WorkspaceModel | null; prompt?: string }): ComponentChild {
  if (memberWithoutConnect()) return h('p', { class: 'fine', 'data-connect': 'role-required' }, 'Connecting is open to testers for now.');
  const notice = h(ConnectNotice, { model });
  return prompt === undefined ? notice : h('div', null, h('p', { class: 'wizard-line' }, prompt), notice);
}
