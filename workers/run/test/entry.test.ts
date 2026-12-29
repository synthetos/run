import { describe, expect, it } from 'vitest';
import * as main from '../src/index.ts';
import { PendantRoom } from '../src/pendantRoom.ts';

describe('the Worker entry module', () => {
  it('exports the fetch handler and the pendant room class, nothing else (every named export is an entrypoint)', () => {
    expect(Object.keys(main).sort()).toEqual(['PendantRoom', 'default']);
    expect(main.PendantRoom).toBe(PendantRoom);
    expect(typeof main.default.fetch).toBe('function');
  });
});
