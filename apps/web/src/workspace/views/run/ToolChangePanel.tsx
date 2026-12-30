/** @jsxImportSource preact */
import type { FileFacts } from '../../../gcode-worker/fileFacts.ts';
import { machineInput } from '../../advisorState.ts';
import { activeJob } from '../../jobModel.ts';
import { selectedMachine } from '../../library.ts';

function dialSetting(tool: number | null, facts?: FileFacts) {
  const machine = activeJob.value?.machine;
  if (!machine || machine.id !== selectedMachine.value?.id || tool === null) return null;
  const runs = facts?.toolRuns.filter(r => r.tool === tool);
  if (runs?.length !== 1 || runs[0]?.speeds.length !== 1) return null;
  const rpm = runs[0].speeds[0];
  return dialFor(rpm);
}

function dialFor(rpm: number | undefined) {
  const matches = machineInput.value.machine?.spindle.dial?.filter(d => d.rpm === rpm);
  return matches?.length === 1 ? matches[0]?.setting : null;
}

export function ToolChangePanel({tool, facts, advanced}: {tool:number|null; facts:FileFacts|undefined; advanced:boolean}) {
  const dial = dialSetting(tool, facts);
  return <ol class="tool-steps">
    <li>Change the bit.</li>
    {dial && <li>Set the router dial to {dial}.</li>}
    <li>{advanced ? 'Zero Z on the new bit.' : 'Zero Z on the new bit: Zero on the Z row, under Position.'}</li>
  </ol>;
}
