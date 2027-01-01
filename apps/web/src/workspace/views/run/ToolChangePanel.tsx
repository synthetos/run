/** @jsxImportSource preact */
import type { FileFacts } from '../../../gcode-worker/fileFacts.ts';
import { machineInput } from '../../advisorState.ts';
import { Icon } from '../../icons.ts';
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

/** `zeroOff`: why Z cannot be zeroed at this stop, in place of the step that asks for it. `zeroed`: that step is done. */
export function ToolChangePanel({tool, facts, advanced, zeroOff, zeroed}: {tool:number|null; facts:FileFacts|undefined; advanced:boolean; zeroOff:string|null; zeroed:boolean}) {
  const dial = dialSetting(tool, facts);
  return <ol class="tool-steps">
    <li>Change the bit.</li>
    {dial && <li>Set the router dial to {dial}.</li>}
    <li data-done={zeroed}>{zeroOff ?? (advanced ? 'Zero Z on the new bit.' : 'Zero Z: press Zero on the Z row.')}{zeroed && Icon('check', 16)}</li>
  </ol>;
}
