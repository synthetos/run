import { expect, it } from 'vitest';
import { tgSim } from './helpers.ts';

const programs = [
  ['identification', ['{"fb":null}', '{"hv":null}', '{"sr":null}']],
  ['coordinates and modes', ['G21 G90 G1 X1 F600', 'G91 X1', 'G59.1', '{"posx":null}']],
  ['spindle, coolant and stop', ['M3.1 M8', 'G1 X1 F600', 'M0', 'X2', 'M5 M9']],
  ['axis and motor controls', ['{"xam":7}', '{"md":null}', '{"me":null}', '{"xvm":600}']],
  ['hold, flush and resume', ['G1 X30 F600', '!', '%', '~', '{"qr":null}']],
  ['center-format arc', ['G0 X1', 'G3 X0 Y1 I-1 J0 F600', '{"mpoy":null}']],
] as const;

it.each(programs)('440.21 wire replies and outputs for %s', (_name, commands) => {
  const sim = tgSim();
  const trace = commands.map(command => {
    sim.host.sendLine(command);
    sim.clock.advance(450);
    const { stat, hold, spindle, coolant, position } = sim.device.snapshot();
    return { command, replies: sim.host.take(), stat, hold, spindle, coolant, position: position.join(', ') };
  });
  expect(trace).toMatchSnapshot();
});
