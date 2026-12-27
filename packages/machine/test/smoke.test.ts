import { describe } from 'vitest';
import { packageSmoke } from '../../testkit/test/packageSmoke.ts';
import pkg from '../package.json' with { type: 'json' };
import * as mod from '../src/index.ts';

describe('@synthetos/machine', () => {
  packageSmoke(pkg, mod, ['@synthetos/flasher', '@synthetos/protocol', '@synthetos/safety', '@synthetos/schema']);
});
