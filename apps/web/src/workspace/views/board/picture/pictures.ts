import { selectGeneratedBoard, type BoardDefinition } from '@synthetos/schema';
import { familyOf } from '../../../../machine-ui/AxisModes.ts';
import type { BoardPicture } from './types.ts';
import { v8, exampleName, hardwareName } from './tinygV8h.ts';

export const example = v8;
export const pictureFor = (id: string) => [v8].find(item => item.id === id);

interface Selection {
  heading: string;
  board?: BoardDefinition;
  picture?: BoardPicture;
  detail?: string;
}

export function pictureState(dialect: string | null, {hp,hv}: { hp?: number | string; hv?: number | string }): Selection {
  const family = familyOf(dialect);
  if (!family || hp == null || hv == null) return {
    heading: 'Board version not read',
    detail: "Run can't tell which board this is, so it shows no picture. The terminal names are printed on your board.",
  };
  const match = selectGeneratedBoard({family,hp,hv});
  const board = match.kind === 'exact' ? match.board : undefined;
  const picture = board && pictureFor(board.id);
  if (board && picture) return { heading: picture.label, board, picture };
  return {
    heading: board?.name ?? hardwareName(family, hv) ?? family + ' board',
    detail: `Run has a picture of the ${exampleName} only. The terminal names are printed on your board.`,
  };
}
