/** @jsxImportSource preact */
import { jobStep } from '../jobWorkflow.ts';
import { viewRequest } from '../boardNavigation.ts';
import type { LiveView } from '../model.ts';
import { settingsWriteBlocked } from './pending.ts';
import { editBlocked } from './editGate.ts';

function fileOnly(view:LiveView|null) {
  const message = view?.message;
  if (!view || !message || message.snapshot.job?.phase !== 'ready') return false;
  // Explain the gate only. The real view, draft and job never change here.
  const snapshot = {...message.snapshot,job:null};
  const empty = {...view,message:{...message,snapshot}};
  return !editBlocked(empty) && !settingsWriteBlocked(empty);
}

export function WriteReason({view,reason}:{view:LiveView|null;reason:string}) {
  if (!fileOnly(view)) return <>{reason}</>;
  return <>A job is loaded. Open Job and press Close. <button class="small" type="button"
    onClick={()=>{jobStep.value='file';viewRequest.value='job';}}>Open Job</button></>;
}
