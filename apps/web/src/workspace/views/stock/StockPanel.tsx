/** @jsxImportSource preact */
import type { ComponentChild } from 'preact';
import { stockCorner, withTypedCorner } from '../../cornerPosition.ts';
import { executionLock } from '../../fileBridge.ts';
import type { Job } from '../../jobModel.ts';
import { machinesTab } from '../../jobWorkflow.ts';
import { viewRequest } from '../../boardNavigation.ts';
import { pastEdgesText } from '../../placeMargins.ts';
import { placementCut } from '../placementCut.ts';
import { MoreRow, moreOpen } from '../run/MoreRow.tsx';
import { RowInput } from '../fields/RowInput.tsx';
import { StockPlan, cutBox } from './StockPlan.tsx';

interface Props {
  job: Job;
  advanced: boolean;
  material: ComponentChild;
  shape: ComponentChild;
  edit: (change: (job: Job) => Job) => void;
  setup: (patch: Partial<Job['setup']>) => void;
  setStock: (patch: Partial<Job['setup']['stock']>) => void;
}

function FixtureLine({ job, setup }: Props) {
  const { fixture, clamps } = job.setup;
  if (!fixture && !clamps.length) return null;
  const parts = [fixture && 'Sits on: ' + fixture.name + ', ' + fixture.height + ' mm',
    clamps.length ? clamps.length + ' clamps' : null].filter(Boolean);
  return <div class="stock-row" data-stock-fixture="">
    <span title={parts.join(' · ')}>{parts.join(' · ')}</span>
    <button type="button" data-action="job-remove-fixture" class="small quiet-link" aria-label={fixture ? 'Remove fixture' : 'Remove clamps'}
      onClick={() => setup(fixture ? { fixture: null } : { clamps: [] })}>Remove</button>
  </div>;
}

function bedDetails({ job, edit, shape }: Props) {
  const { stock, bed } = job.setup;
  const corner = stockCorner(stock);
  const input = (axis: 'x' | 'y') => <RowInput label={axis.toUpperCase()} value={corner[axis]}
    save={n => edit(j => withTypedCorner(j, { [axis]: n }))} min={-10000} step={1} unit="mm"
    disabled={executionLock.value !== null} error="Enter a valid number."/>;
  return <>
    <div class="stock-row"><span>Shape</span>{shape}</div>
    <div class="stock-row">
      <span title="Measure from the bed's front-left corner to the stock's front-left corner.">Bed corner<small>From its front-left</small></span>
      <div class="field-grid corner-pair">{input('x')}{input('y')}</div>
    </div>
    <div class="stock-row">
      <span>{job.setup.fixture ? 'Fixture sits on' : 'Sits on'}<small>{job.machine ? job.machine.name + '’s bed' : 'Bed for this job'}, Z {bed.toMachine.z.toFixed(2)}</small></span>
      <button type="button" data-action="job-edit-bed" class="small quiet-link" onClick={() => { machinesTab.value = 'mine'; viewRequest.value = 'job-bed'; }}>Edit</button>
    </div>
  </>;
}

export function StockPanel(props: Props) {
  const { job, setStock, advanced } = props;
  const placement = placementCut(job);
  const stated = placement.preview?.facts.stock;
  const stock = job.setup.stock;
  const compact = advanced || moreOpen('stock');
  const plan = { job, compact, stated, placement, save: setStock };
  const cut = cutBox(plan);
  const same = stated && stock.shape !== 'round' && stated.width === stock.width &&
    stated.depth === stock.depth && stated.thickness === stock.thickness;
  const warning = placement.margins && pastEdgesText(placement.margins);
  return <section class="stock-panel" data-setup-section="stock">
    <StockPlan {...plan}/>
    {stated && <small class="stock-source">{same ? 'From line ' + stated.line + ' of the file. Match your real stock.'
      : <><strong>Different from file</strong> · {'The file says ' + stated.width + ' × ' + stated.depth + ' × ' + stated.thickness + ' mm.'}</>}</small>}
    <p class="warn-text" data-setup="past-edge" role="status">{warning}</p>
    {props.material}
    {!compact && cut && <div class="stock-row"><span>Cut</span><span class="mono stock-cut">{cut.label} mm</span></div>}
    <FixtureLine {...props}/>
    {advanced ? bedDetails(props) : <MoreRow step="stock" label="shape, place on the bed" changed={Number(stock.shape !== 'block')}>
      {bedDetails(props)}
    </MoreRow>}
  </section>;
}
