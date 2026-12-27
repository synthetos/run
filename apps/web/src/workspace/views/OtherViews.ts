/**
 * Settings and Safety views, plus the Analyze view export.
 */
import { h, type ComponentChild } from 'preact';
import { CANNOT_GUARANTEE, w1 } from '@synthetos/safety';
import { type BuildInfo, versionLabel } from '../../build-info/buildInfo.ts';
import { signalText } from '../../shell/signal.ts';
import { LibraryBackup } from './LibraryBackup.ts';
import { machineStore, myMaterialStore, ownMaterialStore, toolStore } from '../library.ts';
import { jobSaved } from '../jobModel.ts';
import { Icon } from '../icons.ts';
import { openReport } from '../../report/state.ts';
import { connected, type WorkspaceModel } from '../model.ts';
import { liveNow } from '../liveNow.ts';
import { stopJobSafetyText } from '../stopJobText.ts';
import { Dismissable } from '../notes/Dismissable.ts';
import { AccountPanel } from '../../live/AccountPanel.ts';
import { accountState, signOut } from '../../live/account.ts';
import { requestSignOut } from '../cloud/PendingProjects.ts';
import { setupView } from '../cloud/setupSync.ts';
import { restartSetup } from '../../wizard/setupActions.ts';

function head(title: string, sub: string): ComponentChild {
  return h('div', { class: 'view-head' }, h('div', { class: 'title-block' }, h('h1', null, title), sub === '' ? null : h('p', null, sub)));
}

export { AnalyzeView } from './AnalyzeView.ts';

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
  const saved = toolStore.saved.value && jobSaved.value;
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
        h('button', { type: 'button', class: 'small', 'data-theme-toggle': '', 'aria-label': 'Toggle day/night mode' }, 'Toggle day/night mode'),
      ),
      h(
        'div',
        { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h2', null, 'Kept in this browser')),
        h(
          'dl',
          { class: 'facts' },
          h('div', null, h('dt', null, 'Machines'), h('dd', null, String(machineStore.value.value.length))),
          h('div', null, h('dt', null, 'Tools'), h('dd', null, String(toolStore.value.value.length))),
          h('div', null, h('dt', null, 'My materials'), h('dd', null, String(myMaterialStore.value.value.length + ownMaterialStore.value.value.length))),
          h('div', null, h('dt', null, 'Storage'), h('dd', null, saved ? 'Available' : 'Blocked: changes last for this page only')),
        ),
        h(Dismissable, { id: 'preferences/storage', label: 'the storage note', inNotes: false }, h('p', { class: 'fine' }, 'Stored on this device. Safety records are never synced.')),
      ),
      h('div', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'Version')), h('p', { class: 'mono' }, versionLabel(build))),
    ),
  );
}

/** The Safety view. `model` says what Stop job does on the connection there is now (S4); absent when prerendered. */
export function SafetyView({ model = null }: { readonly model?: WorkspaceModel | null } = {}): ComponentChild {
  const view = model?.live.value ?? null;
  return h(
    'div',
    { class: 'safety-view' },
    head('Safety', 'What this software does and does not do.'),
    h(
      'div',
      { tabindex: 0, class: 'scroll-region' },
      h('div', { class: 'panel' }, h('p', { class: 'safety-repeat' }, ...signalText(w1()))),
      h(
        'div',
        { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h2', null, 'Pause and Stop job')),
        h('p', null, 'Pause and Stop job sit in the same place in every view and are never blocked by sign-in or by a mode. Escape pauses from anywhere. They are controlled stops sent over a channel that is not safety rated, and they may be delayed or never delivered.'),
        h('p', { 'data-safety-view': 'stop-job' }, stopJobSafetyText(view !== null && connected(view), view?.message?.motion === true, view?.message?.snapshot.classification?.dialectId === 'tinyg-en' && (view.message.snapshot.identity?.fb ?? 0) >= 450.04)),
      ),
      h(
        'div',
        { class: 'panel report-panel' },
        h('div', { class: 'panel-head' }, h('h2', null, 'Report a problem')),
        h('p', null, 'Something wrong with run, the firmware or the board? Run gathers what it already knows, shows you every piece before anything is posted, and opens the right place: run or firmware issues on GitHub, or the forum for questions. Reporting sends nothing to the machine.'),
        h('button', { type: 'button', class: 'small', 'data-action': 'report-problem', onClick: () => openReport({ origin: 'safety' }) }, Icon('flag', 14), 'Report a problem'),
      ),
      h('div', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'What this tool cannot guarantee')), h('ol', { class: 'cannot-list' }, CANNOT_GUARANTEE.map((item) => h('li', { key: item }, item)))),
      h('p', { class: 'fine' }, 'The full safety contract is at ', h('a', { href: '/safety/', target: '_blank', rel: 'noopener' }, 'run.synthetos.com/safety'), ' (opens in a new tab, so this workspace keeps its connection).'),
    ),
  );
}
