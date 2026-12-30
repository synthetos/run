import { h, type ComponentChild } from 'preact';
import { retired } from '../memberScope.ts';
import { accountIdentity } from '../live/account.ts';
import { PendantChip } from '../pendant/PendantChip.tsx';
import { PairChipV2, PairSpace } from '../pendant/PairChipV2.tsx';
import { pairAccount, pairSubject } from '../pendant/pairPage.ts';
import { pendantView } from '../pendant/pendantView.ts';
import { eligible } from '../pendant/sessionGuard.ts';
import type { AppShellProps } from './AppShell.ts';

export function pendantSlot(props: AppShellProps & { readonly stopsOnly: boolean }): ComponentChild {
  const model = props.model;
  if (!model || props.stopsOnly || retired.value || typeof location === 'undefined') return null;
  const live = props.liveTab?.value === true && model.live.value.message?.observer === false;
  const v2 = pairSubject(location.hostname, accountIdentity.value, live, props.role?.value.own.length ?? 0);
  if (v2 && props.pairTicket) return h(PairChipV2, { key:v2, subject:v2, pair:props.pairTicket });
  if (props.pairTicket && pairAccount(location.hostname, accountIdentity.value)) return h(PairSpace, {});
  const subject = eligible(location.hostname, accountIdentity.value);
  if (!subject) return null;
  return h(PendantChip, {
    key: subject,
    subject,
    read: () => pendantView(model.live.peek(), props.stop?.peek().band ?? null, performance.now()),
    subscribe: sample => model.live.subscribe(sample),
  });
}
