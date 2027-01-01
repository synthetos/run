/** @jsxImportSource preact */
import { AddHere, canAddHere } from '../tools/AddHere.tsx';
/** Analyze → one operation: its own answers, then the result rows (docs/design/ANALYZE.md §3). */
import type { ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { positive, type AdvisorFields, type AdvisorRow } from '../../advisorModel.ts';
import { machineInput, operationAnswers, operationFields, setOperationField } from '../../advisorState.ts';
import { viewRequest } from '../../boardNavigation.ts';
import { COOLANTS, OPERATION_KINDS, spindleTools } from '../../cuttingQuestions.ts';
import { jobTools } from '../../demoTools.ts';
import { toolFocus } from '../../toolNumbers.ts';
import { toolLabel } from '../../tools/displayName.ts';
import { AnswerField } from './AnswerField.tsx';
import { Card } from './Card.tsx';
import { Choice, Row } from './Choice.tsx';
import { CompareSpeeds } from './CompareSpeeds.tsx';
import { lineRange, time } from './format.ts';
import { OperationDetails } from './OperationDetails.tsx';
import { operationTitle } from './pages.ts';
import { ResultRows } from './ResultRows.tsx';
import { goodPlan } from './results.ts';

function ToolQuestion({ id, chosen }: { readonly id: string; readonly chosen: string }) {
  const options = spindleTools(jobTools.value);
  if (!options.length && canAddHere()) return <Row label="Which tool is in the spindle?">
    <AddHere pick={value => setOperationField(id, 'tool', value)}/>
    <small>The file does not name it.</small>
  </Row>;
  const known = options.some(([v]) => v === chosen);
  const field = `advisor-operation-tool-${id}`;
  return <div class="analyze-row">
    <label class="analyze-row-label" for={field}>{known ? 'Tool' : 'Which tool is in the spindle?'}</label>
    <div class="analyze-row-answers">
      <select id={field} data-advisor-field="tool" value={known ? chosen : ''} onChange={e => setOperationField(id, 'tool', e.currentTarget.value)}>
        <option value="">Choose…</option>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
      <small>The file does not name it.</small>
    </div>
  </div>;
}

function KindQuestion({ id, kind }: { readonly id: string; readonly kind: string }) {
  const [changing, change] = useState(false);
  const known = OPERATION_KINDS.find(([v]) => v === kind);
  const own = operationFields(id)['kind'] !== undefined;
  if (known !== undefined && !changing) {
    return <Row label="Kind of cut">
      <strong data-advisor="kind">{known[1]}</strong>
      {own ? null : <small>from the name</small>}
      <button type="button" class="small" data-action="change-kind" onClick={() => change(true)}>Change</button>
    </Row>;
  }
  return <Row label="Kind of cut">
    <Choice name="kind" label="What kind of cut is it?" value={kind} options={OPERATION_KINDS} onPick={v => { setOperationField(id, 'kind', v); change(false); }} />
  </Row>;
}

function CutAnswers({ id, fields, flutes }: { readonly id: string; readonly fields: AdvisorFields; readonly flutes: number | null }) {
  const well = (key: string, label: string) => <AnswerField name={key} label={label} unit="mm" width={112} value={positive(fields[key])}
    positive error="Above 0." save={v => setOperationField(id, key, String(v))} />;
  return <>
    <Row label="From your CAM setup">
      {well('ap', 'Depth of cut')}
      {fields['kind'] === 'drill' ? null : well('ae', 'Stepover')}
      {flutes === null ? null : <span class="analyze-fact"><small>Flutes</small><b>{flutes}</b></span>}
    </Row>
    <Row label="Coolant">
      <Choice name="coolant" label="Coolant" value={fields['coolant'] ?? ''} options={COOLANTS} onPick={v => setOperationField(id, 'coolant', v)} />
    </Row>
  </>;
}

/** What the check still needs from somewhere else, with the way there. */
function Missing({ row, material, quiet, onMachine }: { readonly row: AdvisorRow; readonly material: string | null; readonly quiet: boolean; readonly onMachine: () => void }) {
  if (material === null) return <p data-advisor="needs-input">Choose a material to check cutting conditions. <button type="button" class="small" data-action="open-setup" onClick={() => { viewRequest.value = 'setup'; }}>Go to Stock</button></p>;
  if (machineInput.value.machine === null) return <p data-advisor="needs-input">Needed first: <button type="button" class="small" data-action="analyze-machine" onClick={onMachine}>Spindle and frame</button></p>;
  if (goodPlan(row)?.provenance.placeholder) return <p data-advisor="placeholder">From placeholder data. Not advice yet.</p>;
  return row.problem === null || quiet ? null : <p data-advisor="needs-input">{row.problem}</p>;
}

/** True while a question on this card is still empty. The empty field says so itself. */
const unanswered = (fields: AdvisorFields, toolKnown: boolean): boolean =>
  !toolKnown || ['kind', 'ap', 'coolant', ...(fields['kind'] === 'drill' ? [] : ['ae'])].some((key) => (fields[key] ?? '') === '');

function MissingTool({ number }: { readonly number: number }) {
  return <Row label={`Add T${number} to the tool library.`}>
    <button type="button" class="small" data-action="open-tools" onClick={() => { toolFocus.value = number; viewRequest.value = 'tools'; }}>Add it</button>
  </Row>;
}

/** The tool, the file lines and the time, under the title. */
function leadText({ operation: { tool, summary } }: AdvisorRow, title: string): string {
  const label = toolLabel(tool, jobTools.value);
  return [label === title ? null : label, lineRange(summary.fromLine, summary.toLine),
    summary.seconds === null ? null : `At least ${time(summary.seconds)}`].filter(Boolean).join(' · ');
}

type Tab = 'summary' | 'compare' | 'details';

export interface OperationCardProps {
  readonly refreshing?: boolean;
  readonly row: AdvisorRow;
  readonly number: number;
  readonly material: string | null;
  readonly advanced: boolean;
  readonly footer: ComponentChild;
  readonly onMachine: () => void;
}

function quietResult(tab: Tab, fields: AdvisorFields, known: boolean): boolean {
  return tab !== 'compare' && unanswered(fields, known);
}

export function OperationCard({ refreshing, row, number, material, advanced, footer, onMachine }: OperationCardProps) {
  const [picked, pick] = useState<Tab>('summary');
  const { id, tool } = row.operation;
  const tools = jobTools.value;
  const fields = operationAnswers(row.operation);
  const entry = tools.find((t) => t.number === (tool ?? positive(fields['tool'])));
  const title = operationTitle(row, tools);
  const tab = advanced ? picked : 'summary';
  const tabs = <Choice name="operation-tab" label="Results" value={tab} options={[['summary', 'Summary'], ['compare', 'Compare speeds'], ['details', 'Details']]} onPick={v => pick(v as Tab)} />;
  return <Card name="operation" operation={id} title={`${number} · ${title}`} lead={refreshing ? null : leadText(row, title)} aside={advanced ? tabs : null} footer={footer}>
    {tool === null ? <ToolQuestion id={id} chosen={fields['tool'] ?? ''} /> : entry === undefined && tool > 0 ? <MissingTool number={tool} /> : null}
    <KindQuestion id={id} kind={fields['kind'] ?? ''} />
    <CutAnswers id={id} fields={fields} flutes={entry?.tool.geometry.flutes ?? null} />
    {refreshing ? null : <>
      {tab === 'summary' ? <ResultRows row={row} material={material ?? ''} /> : tab === 'compare' ? <CompareSpeeds row={row} /> : <OperationDetails row={row} />}
      <Missing row={row} material={material} quiet={quietResult(tab, fields, entry !== undefined)} onMachine={onMachine} />
    </>}
  </Card>;
}
