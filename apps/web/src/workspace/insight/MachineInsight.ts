/**
 * The Advanced block under the jog controls (owner, 2026-11-09): "Planner" (buffer, queued motion, lines, report
 * age) and "Cutting" (tool, spindle, feed, chip load, surface speed against the job's material). Read only: it shows
 * live state already polled and sends nothing to the board. Hidden while no board is connected.
 */
import { h, type ComponentChild } from 'preact';
import { DIALECTS } from '@synthetos/protocol';
import { connected, type LiveView, type WorkspaceModel } from '../model.ts';
import { ageText } from '../reportAge.ts';
import { material } from '../library.ts';
import { runTools } from '../run/reviewedRun.ts';
import { activeJob } from '../jobModel.ts';
import { plannerRows } from './plannerModel.ts';
import { cuttingRows, type CuttingRows } from './cuttingModel.ts';
import { cuttingList, plannerList } from './insightLists.ts';

export { cuttingList, plannerList };

type Message = NonNullable<LiveView['message']>;
type Job = Message['snapshot']['job'];

function reading(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}

function fileSpeed(job: Job): number | null {
  const speeds = job?.report?.speeds ?? [];
  return speeds.length === 1 ? (speeds[0] ?? null) : null;
}

function liveCutting(m: Message, fileTool: number | null): CuttingRows {
  const { live, job } = m.snapshot;
  const materialId = activeJob.value?.setup.stock.materialRef.id ?? null;
  const speed = fileSpeed(job);
  const on = typeof live.spe === 'number' ? live.spe === 1 : typeof live.spc === 'number' ? live.spc !== 0 : null;
  return cuttingRows({
    toolNumber: reading(live.tool),
    toolLive: live.srList?.includes('tool') === true,
    fileTool: job !== null && job.startedAt !== null && job.endedAt === null ? fileTool : null,
    tools: runTools.value,
    materialId: materialId === '' ? null : materialId,
    material: materialId === null || materialId === '' ? null : material(materialId),
    vel: reading(live.vel),
    feed: reading(live.feed),
    sps: reading(live.sps),
    spindleOn: on,
    fileSpeed: speed,
    inches: m.dro.units === 'in',
  });
}

export function MachineInsight({ model, fileTool = null }: { readonly model: WorkspaceModel | null; readonly fileTool?: number | null }): ComponentChild {
  const view = model?.live.value ?? null;
  if (view === null || !connected(view) || view.message === null) return null;
  const m = view.message;
  const snap = m.snapshot;
  const live = snap.live;
  const job = snap.job;
  const plannerBlocks = DIALECTS.find((d) => d.id === snap.classification?.dialectId)?.limits.plannerBlocks ?? null;
  const planner = plannerRows({ qr: reading(live.qr), plannerBlocks, job });
  const cutting = liveCutting(m, fileTool);
  return h(
    'section',
    { class: 'insp sec-insight', 'aria-label': 'Planner and cutting', 'data-insight': 'block' },
    h('h3', null, 'Planner'),
    plannerList(planner, ageText(view).text),
    h('h3', null, 'Cutting'),
    cuttingList(cutting),
  );
}
