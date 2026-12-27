import type { AccountContent } from './recordReaders.ts';
import { toolDisplayName } from '../tools/displayName.ts';
import { copyProject } from '../../projects/copyProject.ts';
export function browserCopy<T extends AccountContent>(content: T, id: string): T {
  if ('jobs' in content) return copyProject(content, id, `${content.name.slice(0, 100)} (from this browser)`) as T;
  // The setup record has no name and is never copied (queueConflict.ts keeps the account version); the id is all.
  if (!('name' in content)) return { ...content, id };
  return { ...content, id, name: `${('geometry' in content ? toolDisplayName(content) : content.name).slice(0, 100)} (from this browser)` }; }
