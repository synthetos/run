import { keepChoices } from './scaling.ts';
import { axisDraft } from './axisDraft.ts';
import { setDraft } from '../../../boardFacts.ts';
import type { LiveView } from '../../../model.ts';
import { defsFor } from '../../../settings/defs.ts';
import { editBlocked, plannedDrafts } from '../../../settings/editGate.ts';
import { writableKey } from '../../../settings/pending.ts';
import { boardInches } from '../../../settings/meta.ts';
import { pictureState } from '../picture/pictures.ts';
import { applyPatch, type Patch } from './changes.ts';
import { v8Setup } from './boards/tinygV8h.ts';

export type Editor = NonNullable<ReturnType<typeof setupFor>>;

export function setupFor(view: LiveView | null) {
  const snap = view?.message?.snapshot;
  const defs = defsFor(view);
  if (!view || !snap || !defs || snap.base === 'NOT_CONNECTED' || snap.classification?.dialectId !== defs.dialect) return null;
  const {picture} = pictureState(defs.dialect, snap.identity ?? {});
  const board = v8Setup(defs);
  if (!picture || !board || board.id !== picture.id) return null;
  const read = view.readout.settings;
  const draft = plannedDrafts(view);
  const values = {...read,...draft};
  const inches = boardInches(view);
  const blocked = editBlocked(view);
  function editable(key: string) {
    const def = defs?.tokens.get(key);
    return !blocked && typeof read[key] === 'number' && !!def?.write && !(inches && def.convert) && writableKey(key,defs!.dialect);
  }
  function change(patch: Patch | null, typedAngle?: string) {
    if (!patch || editBlocked(view)) return false;
    const {edits,remember} = axisDraft(board!,plannedDrafts(view),patch,read);
    if (!Object.entries(edits).every(([k,v]) => v === null || (editable(k) && Number.isFinite(v)))) return false;
    applyPatch(read,edits,setDraft,typedAngle);
    keepChoices(draft,plannedDrafts(view),Object.keys(edits));
    remember(plannedDrafts(view));
    return true;
  }
  return { board, picture, read, draft, values, inches, blocked, defs, editable, change, view };
}
