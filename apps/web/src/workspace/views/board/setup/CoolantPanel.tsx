/** @jsxImportSource preact */
import { viewRequest } from '../../../boardNavigation.ts';
import { selectedMachine } from '../../../library.ts';
import { COOLANT_WIRING } from '../../../coolant.ts';
import { CoolantWiringPanel, WIRED_TO } from '../CoolantWiring.tsx';

export function CoolantPanel() {
  if (selectedMachine.value) return <CoolantWiringPanel/>;
  return <div data-coolant-wiring="no-machine">
    <p>Coolant is kept with your machine.</p>
    <fieldset class="coolant-wiring" disabled>
      <legend>{WIRED_TO}</legend>
      {COOLANT_WIRING.map(([value,label])=><label key={value} class="coolant-choice">
        <input type="radio" name="coolant-wiring" value={value}/><span>{label}</span></label>)}
    </fieldset>
    <button type="button" onClick={()=>{
      viewRequest.value='machines';
    }}>Choose a machine</button>
  </div>;
}
