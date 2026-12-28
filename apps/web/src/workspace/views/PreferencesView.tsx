import { h, type ComponentChild } from 'preact';
import { type BuildInfo, versionLabel } from '../../build-info/buildInfo.ts';
import { toggleBrowserTheme } from '../../theme/theme.ts';
import { LibraryBackup } from './LibraryBackup.tsx';
import { machineStore, myMaterialStore, ownMaterialStore, toolStore } from '../library.ts';
import { jobSaved } from '../jobModel.ts';
import { type WorkspaceModel } from '../model.ts';
import { liveNow } from '../liveNow.ts';
import { Dismissable } from '../notes/Dismissable.tsx';
import { AccountPanel } from '../../live/AccountPanel.tsx';
import { accountState, signOut } from '../../live/account.ts';
import { requestSignOut } from '../cloud/PendingProjects.tsx';
import { setupView } from '../cloud/setupSync.ts';
import { restartSetup } from '../../wizard/setupActions.ts';

function head(title: string, sub: string): ComponentChild {
  return h('div', { class: 'view-head' }, h('div', { class: 'title-block' }, h('h1', null, title), sub === '' ? null : h('p', null, sub)));
}

export const SETUP_AGAIN = 'Run setup again';
export const SETUP_AGAIN_TEXT = 'Walk through machine, firmware, homing, tools and a first project again.';

/** "Run setup again" (first-run design §6.1): brings the setup wizard back at step 1 for a signed-in account. */
function SetupPanel(): ComponentChild {
  if (!setupView.value.account) return null;
  return h(
    'div',
    { class: 'panel', 'data-region': 'setup-again' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Setup')),
    h('p', { class: 'fine' }, SETUP_AGAIN_TEXT),
    h('button', { type: 'button', class: 'small', 'data-action': 'run-setup-again', onClick: restartSetup }, SETUP_AGAIN),
  );
}

/** True while a machine is connected or connecting (any LIVE step): sign-out is refused then (T-S58). */

export function PreferencesView({ build, model = null, backupActive = true }: { readonly backupActive?: boolean; readonly build: BuildInfo; readonly model?: WorkspaceModel | null }): ComponentChild {
  const saved = jobSaved.value && [machineStore, toolStore, myMaterialStore, ownMaterialStore].every(store => store.saved.value);
  const live = liveNow(model);
  return h(
    'div',
    { class: 'settings-view' },
    head('Preferences', ''),
    h(
      'div',
      { tabindex: 0, role: 'region', 'aria-label': 'Preference controls', class: 'scroll-region' },
      h(AccountPanel, { state: accountState.value, live, onSignOut: () => requestSignOut(() => void signOut(() => liveNow(model))) }),
      h(SetupPanel, null),
      h(LibraryBackup, { live, active: backupActive }),
      h(
        'div',
        { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h2', null, 'Theme')),
        h(Dismissable, { id: 'preferences/theme-hint', label: 'the theme note', inNotes: false }, h('p', { class: 'fine' }, 'Run follows your system theme until you switch.')),
        h('button', { type: 'button', class: 'small', onClick: toggleBrowserTheme, 'aria-label': 'Toggle day/night mode' }, 'Toggle day/night mode'),
      ),
      h(
        'div',
        { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h2', null, 'Kept in this browser')),
        h(
          'dl',
          { class: 'facts' },
          h('div', null, h('dt', null, 'Machines'), h('dd', null, String(machineStore.kept().length))),
          h('div', null, h('dt', null, 'Tools'), h('dd', null, String(toolStore.kept().length))),
          h('div', null, h('dt', null, 'My materials'), h('dd', null, String(myMaterialStore.kept().length + ownMaterialStore.kept().length))),
          h('div', null, h('dt', null, 'Storage'), h('dd', null, saved ? 'Available' : 'Blocked: changes last for this page only')),
        ),
        h(Dismissable, { id: 'preferences/storage', label: 'the storage note', inNotes: false }, h('p', { class: 'fine' }, 'Stored on this device. Safety records are never synced.')),
      ),
      h('div', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'Version')), h('p', { class: 'mono' }, versionLabel(build))),
    ),
  );
}
