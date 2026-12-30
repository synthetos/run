/** @jsxImportSource preact */
/** Analyze → Spindle and frame: every machine fact the cutting check needs, in one card, saved as you type. */
import type { ComponentChild } from 'preact';
import { machineFields, setMachineFields } from '../../advisorState.ts';
import { viewRequest } from '../../boardNavigation.ts';
import { FRAMES, SPINDLES, feedsNeeded } from '../../cuttingQuestions.ts';
import { selectedMachine, type MachineProfile } from '../../library.ts';
import { AnswerField } from './AnswerField.tsx';
import { Card } from './Card.tsx';
import { Choice, Row } from './Choice.tsx';
import { DialTable } from './DialTable.tsx';
import { dialRows, MAX_POSITIONS, withMachineAnswer, withPositions } from './dialSpread.ts';
import { Mark } from './Mark.tsx';

const answer = (key: string, value: string): void => setMachineFields(withMachineAnswer(machineFields.value, key, value));

function saved(key: string): number | null {
  const text = (machineFields.value[key] ?? '').trim();
  return text === '' || !Number.isFinite(Number(text)) ? null : Number(text);
}

function Speeds() {
  const fields = machineFields.value;
  const low = saved('minRpm'), high = saved('maxRpm');
  const rows = dialRows(fields);
  const crossed = low !== null && high !== null && high < low;
  return <Row label="Speed range">
    <AnswerField name="minRpm" label="Lowest" unit="rpm" width={122} value={low} min={0} error="0 or more." save={v => answer('minRpm', String(v))} />
    <div>
      <AnswerField name="maxRpm" label="Highest" unit="rpm" width={122} value={high} min={low ?? 0} positive error="At least the lowest speed." save={v => answer('maxRpm', String(v))} />
      {crossed ? <span class="field-error">At least the lowest speed.</span> : null}
    </div>
    <AnswerField name="powerKw" label="Power" unit="kW" width={128} empty="On its label" value={saved('powerKw')} positive error="Above 0." save={v => answer('powerKw', String(v))} />
    {fields['spindle'] === 'dial-router' && rows.length > 0
      ? <AnswerField name="dial" label="Dial positions" width={104} value={rows.length} min={2} max={MAX_POSITIONS} error={`2 to ${MAX_POSITIONS}.`}
        save={count => { const dial = withPositions(fields, count); if (dial !== null) answer('dial', dial); }} />
      : null}
  </Row>;
}

function Feeds({ machine }: { readonly machine: MachineProfile }) {
  const { xy, z } = feedsNeeded(machine);
  if (!xy && !z) return null;
  const feed = (key: string, label: string) => <AnswerField name={key} label={label} unit="mm/min" width={150} value={saved(key)} positive error="Above 0." save={v => answer(key, String(v))} />;
  return <Row label="Fastest feeds">{xy ? feed('xy', 'Fastest XY feed') : null}{z ? feed('z', 'Fastest Z feed') : null}</Row>;
}

function NoMachine({ footer }: { readonly footer: ComponentChild }) {
  return <Card name="machine" title="Spindle and frame" footer={footer}>
    <p>Choose your machine in Machines.</p>
    <p><button type="button" class="small" data-action="open-machines" onClick={() => { viewRequest.value = 'machines'; }}>Open Machines</button></p>
  </Card>;
}

export function MachineCard({ footer }: { readonly footer: ComponentChild }) {
  const machine = selectedMachine.value;
  if (machine === null) return <NoMachine footer={footer} />;
  const fields = machineFields.value;
  const foot = <><span class="analyze-saved"><Mark kind="ok" />Saved as you type</span>{footer}</>;
  return <Card name="machine" title="Spindle and frame" lead={Object.keys(fields).length ? `Saved with ${machine.name}.` : null} footer={foot}>
    <Row label="How stiff is the machine?">
      <Choice name="frame" label="How stiff is the machine?" value={fields['frame'] ?? ''} options={FRAMES} onPick={v => answer('frame', v)} />
    </Row>
    <Row label="How is speed set?">
      <Choice name="spindle" label="How is speed set?" value={fields['spindle'] ?? ''} options={SPINDLES} onPick={v => answer('spindle', v)} />
    </Row>
    <Speeds key={machine.id} />
    {fields['spindle'] === 'dial-router' ? <DialTable key={`dial-${machine.id}`} fields={fields} onSave={dial => answer('dial', dial)} /> : null}
    <Feeds key={`feeds-${machine.id}`} machine={machine} />
  </Card>;
}
