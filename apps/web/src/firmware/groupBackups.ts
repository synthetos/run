import type { FirmwareHubView } from '../workspace/model.ts';

type Copy = FirmwareHubView['firmware'][number];
export interface BackupGroup {
  readonly latest: Copy;
  readonly ids: readonly string[];
}

/** Only positively identified copies share a row. Delete uses all ids, other actions the newest. */
export function groupBackups(records: readonly Copy[]): BackupGroup[] {
  const groups = new Map<string, { latest: Copy; ids: string[] }>();
  for (const copy of [...records].sort((a, b) => b.takenAt.localeCompare(a.takenAt))) {
    const { boardId, imageKind, imageDigest } = copy;
    const key = boardId && imageKind && imageDigest ? JSON.stringify([boardId, imageKind, imageDigest]) : 'single:' + copy.id;
    const group = groups.get(key);
    if (group) group.ids.push(copy.id);
    else groups.set(key, { latest: copy, ids: [copy.id] });
  }
  return [...groups.values()];
}
