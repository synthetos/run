/** @jsxImportSource preact */
import { AddHere, canAddHere } from '../tools/AddHere.tsx';
import { chooseSpindleTool, spindleToolChoice } from '../../advisorState.ts';
import { spindleTools } from '../../cuttingQuestions.ts';
import { jobTools } from '../../demoTools.ts';
import { CheckRow } from '../../ui.ts';

/** The number picked for the tool in the spindle, while the Library still has it; else null. */
export function pickedTool(): string | null {
  const choice = String(spindleToolChoice.value);
  return spindleTools(jobTools.value).some(([number]) => number === choice) ? choice : null;
}

interface Props {
  readonly question: string;
  readonly attr: string;
  readonly onView: (view: string) => void;
}

/** Check's row for a file that names no tool: the question with the Library's tools, and then the answer. */
export function SpindleTool({ question, attr, onView }: Props) {
  const options = spindleTools(jobTools.value);
  const picked = pickedTool();
  // An empty Library has nothing to pick from: the way to a first tool stands in place of the list.
  if (options.length === 0) {
    return <CheckRow tone="todo" label={question} attr={attr}
      action={canAddHere() ? <AddHere check pick={chooseSpindleTool}/> : <button type="button" class="small" data-action="missing-tool" onClick={() => onView('tools')}>Library</button>}/>;
  }
  return <>
    <CheckRow tone={picked === null ? 'todo' : 'ok'} label={picked === null ? question : 'Tool in the spindle'} attr={attr}/>
    <li class="check-pick">
      <select data-check="spindle-tool" aria-label="Tool in the spindle" value={picked ?? ''} onChange={e => chooseSpindleTool(e.currentTarget.value)}>
        <option value="" disabled>Choose the tool</option>
        {options.map(([number, text]) => <option key={number} value={number}>{text}</option>)}
      </select>
    </li>
  </>;
}
