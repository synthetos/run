/**
 * The Advanced block under the jog controls (owner, 2026-11-09): "Planner" (buffer, queued motion, lines, report
 * age) and "Cutting" (tool, spindle, feed, chip load, surface speed against the job's material). Read only: it shows
 * live state already polled and sends nothing to the board. Hidden while no board is connected.
 */
import { h, type ComponentChild } from 'preact';
import { DIALECTS } from '@synthetos/protocol';
import { connected, type WorkspaceModel } from '../model.ts';
import { ageText } from '../reportAge.ts';
import { material, toolStore } from '../library.ts';
import { activeJob } from '../jobModel.ts';
import { plannerRows } from './plannerModel.ts';
import { cuttingRows } from './cuttingModel.ts';
import { cuttingList, plannerList } from './insightLists.ts';

export { cuttingList, plannerList };

export function MachineInsight({ model, fileTool = null }: { readonly model: WorkspaceModel | null; readonly fileTool?: number | null }): ComponentChild {
  const view = model?.live.value ?? null;
  if (view === null || !connected(view) || view.message === null) return null;
  const m = view.message;
  const snap = m.snapshot;
  const live = snap.live;
  const job = snap.job;
  const plannerBlocks = DIALECTS.find((d) => d.id === snap.classification?.dialectId)?.limits.plannerBlocks ?? null;
  const planner = plannerRows({ qr: typeof live.qr === 'number' ? live.qr : null, plannerBlocks, job });
  const materialId = activeJob.value?.setup.stock.materialRef.id ?? null;
  const speeds = job?.report?.speeds ?? [];
  const on = typeof live.spe === 'number' ? live.spe === 1 : typeof live.spc === 'number' ? live.spc !== 0 : null;
  const cutting = cuttingRows({
    toolNumber: typeof live.tool === 'number' ? live.tool : null,
    toolLive: live.srList?.includes('tool') === true,
    fileTool: job !== null && job.startedAt !== null && job.endedAt === null ? fileTool : null,
    tools: toolStore.value.value,
    materialId: materialId === '' ? null : materialId,
    material: materialId === null || materialId === '' ? null : material(materialId),
    vel: typeof live.vel === 'number' ? live.vel : null,
    feed: typeof live.feed === 'number' ? live.feed : null,
    sps: typeof live.sps === 'number' ? live.sps : null,
    spindleOn: on,
    fileSpeed: speeds.length === 1 ? (speeds[0] ?? null) : null,
    inches: m.dro.units === 'in',
  });
  return h(
    'section',
    { class: 'insp sec-insight', 'aria-label': 'Planner and cutting', 'data-insight': 'block' },
    h('h3', null, 'Planner'),
    plannerList(planner, ageText(view).text),
    h('h3', null, 'Cutting'),
    cuttingList(cutting),
  );
}
