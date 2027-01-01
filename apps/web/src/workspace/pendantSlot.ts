import { h, type ComponentChild } from 'preact';
import { pendantStores } from '@synthetos/contracts';
import { retired } from '../memberScope.ts';
import { accountIdentity } from '../live/account.ts';
import { PairChipV2 } from '../pendant/PairChipV2.tsx';
import { pairAccount } from '../pendant/pairPage.ts';
import type { AppShellProps } from './AppShell.ts';

function storesAvailable(){
  return Boolean(pendantStores.apple || pendantStores.google);
}

export function pendantSlot(props: AppShellProps & { readonly stopsOnly: boolean }): ComponentChild {
  const model = props.model;
  if (!model || props.stopsOnly || retired.value || typeof location === 'undefined') return null;
  const v2 = pairAccount(location.hostname, accountIdentity.value);
  if (v2 && props.pairTicket) {
    const message=model.live.value.message;
    const connected=!!(props.liveTab?.value && props.role?.value.own.length===1 &&
      message && !message.observer && message.snapshot?.base!=='NOT_CONNECTED');
    return h(PairChipV2, { ...props.pairTicket.control?.value, key:v2, subject:v2, pair:props.pairTicket, connected,
      available:storesAvailable() });
  }
  return null;
}
