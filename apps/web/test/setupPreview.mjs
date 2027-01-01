// From apps/web: RUN_E2E_FAKE_SERIAL=1 node test/setupPreview.mjs
// Temporary, local preview until Setup has a tab. Neither ordinary build includes this entry.
import { build } from 'vite';
await build({
  mode:'fake-serial',
  plugins:[{
    name:'setup-preview',
    enforce:'pre',
    transform(source,id) {
      if (!id.endsWith('/workspace/views/BoardView.tsx')) return;
      return source.replace("import { OverviewTab } from './board/overview.tsx';",
        "import { SetupPage as OverviewTab } from './board/setup/SetupPage.tsx';")
        .replace('h(OverviewTab, { view })',"tab === 'overview' && h(OverviewTab, { view, model })")
        .replace('h(ReviewPanel, { model })',"tab === 'overview' ? null : h(ReviewPanel, { model })")
        .replace('h(PendingBar, { model })',"tab === 'overview' ? null : h(PendingBar, { model })");
    },
  }],
});
