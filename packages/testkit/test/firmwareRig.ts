import type { Sim } from '../src/simHost.ts';
import type { TinyGEdgeNextModel } from '../src/firmware/edgeNext.ts';
import type { TinyG440Model } from '../src/firmware/tg440.ts';
import { statuses } from './helpers.ts';

export type AnySim = Sim<TinyGEdgeNextModel> | Sim<TinyG440Model>;

export function send(sim: AnySim, line: string, ms = 30): number[] {
  sim.host.take();
  sim.host.sendLine(line);
  sim.clock.advance(ms);
  return statuses(sim.host.take());
}
