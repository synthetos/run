import { expect, it } from 'vitest';
import { releasePoints } from '../src/firmware/releasePoints.ts';

it.each(['- Fix', '## For users\n\n## Details\n- Fix', '## For users elsewhere\n- Fix'])('does not infer release points from %s', text => {
  expect(releasePoints(text)).toEqual([]);
});

it('only reads direct bullets in the user section', () => {
  expect(releasePoints('## Intro\r\n- Before\r\n## For users\r\n- One\r\n- Two\r\n### Other\r\n- After')).toEqual(['One', 'Two']);
});

it('takes three nonempty points, removes links and limits each to 90 characters', () => {
  expect(releasePoints('## For users\n- \n- See [notes](https://example.org)\n- https://example.org\n- Two\n- ' + 'x'.repeat(102) + '\n- Four'))
    .toEqual(['See notes', 'Two', 'x'.repeat(90)]);
});
