// Stream comparison cases to the Flutter repository without creating a corpus on disk.
import { once } from 'node:events';
import { cases, pinned } from './corpus.ts';

const seed = Number(process.argv[2] ?? 713);
const count = Number(process.argv[3] ?? 200000);
if (!Number.isSafeInteger(seed) || !Number.isSafeInteger(count) || count <= 0) throw new RangeError('seed or count');
for (const stream of [pinned(), cases(seed, count)]) {
  for (const item of stream) {
    if (!process.stdout.write(JSON.stringify(item) + '\n')) await once(process.stdout, 'drain');
  }
}
