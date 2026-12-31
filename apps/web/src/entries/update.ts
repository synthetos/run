import { serveFirmwareCatalog } from '../live/firmwareCatalog.ts';
/** Separate update entry: no workspace shell, account or control worker. */
import { render, h } from 'preact';
import { startFirmwareWorker } from '../machine-worker/firmwareClient.ts';
import { installTrustedTypes } from '../security/tt.ts';
import { startTheme } from '../theme/theme.ts';
import { portChooserAvailable } from '../live/portChooser.ts';
import { UpdateController } from '../update/controller.ts';
import { UpdateFlow } from '../update/UpdateFlow.ts';
import { BoardBar } from '../update/BoardBar.ts';
import '../styles/base.css';
import '../styles/firmware-cards.css';
import '../styles/flash-confirm.css';
import '../styles/update.css';

const trustedTypes = installTrustedTypes();
startTheme();
const root = document.getElementById('firmware-update');
const supported = trustedTypes !== null && portChooserAvailable();
/** The board in the top bar: a second root, filled only once the updater runs (it is empty markup until then). */
function showBoard(controller: UpdateController): void {
  const bar = document.getElementById('update-board');
  if (bar !== null && bar !== root) render(h(BoardBar, { controller }), bar);
}
if (root !== null) {
  root.replaceChildren();
  render(h(UpdateFlow, { controller: null, supported, failure: null }), root);
  if (supported) {
    const worker = startFirmwareWorker(trustedTypes);
    if (worker !== null) {
      serveFirmwareCatalog(worker);
      const controller = new UpdateController(worker);
      void controller.init().then(() => {
        render(h(UpdateFlow, { controller, supported, failure: null }), root);
        showBoard(controller);
      }).catch(() => {
        worker.terminate();
        render(h(UpdateFlow, { controller: null, supported: false, failure: 'Run could not open local backup storage. Allow this site to store data, then reload. Nothing was connected.' }), root);
      });
    }
  }
}
document.documentElement.dataset['ready'] = 'true';
