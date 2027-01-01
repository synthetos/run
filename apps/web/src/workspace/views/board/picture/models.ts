import { geometry } from './tinygV8h.geometry.ts';
import layout from './tinygV8h.model.json' with { type: 'json' };
import { v8 } from './tinygV8h.ts';

// Imported only by the deferred viewer.
export function modelFor(id:string) {
  if (id === v8.id) return {geometry,layout};
  throw new Error('Board geometry unavailable');
}
