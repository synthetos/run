import { expect, it, vi } from 'vitest';
import { documentBoundary } from '../src/memberScope.ts';
import { toggleTheme } from '../src/theme/theme.ts';
import { saveDockHeight } from '../src/workspace/dock/dockSize.ts';
import { dismissOffer } from '../src/firmware/offerMemory.ts';
import { History } from '../src/terminal/history.ts';

it('ignores stale presentation, offer and terminal writes after retirement', () => {
  const disk = { getItem: () => null, setItem: vi.fn() };
  const accept = documentBoundary(() => true, () => {}, vi.fn());
  accept('alice');
  const history = new History('default', { storage: disk });
  accept(null);
  toggleTheme({ documentElement: { getAttribute: () => null, setAttribute() {} }, querySelectorAll: () => [] }, () => disk, () => false);
  history.add('M9');
  saveDockHeight(220, disk);
  dismissOffer('board', '1', disk);
  expect(disk.setItem).not.toHaveBeenCalled();
});
