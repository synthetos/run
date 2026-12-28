import { expect, it } from 'vitest';
import { enSim } from './helpers.ts';

const scenarios = [
  { name: 'identity and status', lines: ['{"fb":null,"fv":null,"hv":null,"tid":77}', '{"sr":null}', '{"rt":null}'] },
  { name: 'units, modal conflict and queue drain', lines: ['G21 G90 G1 X1 F600', 'G90 G91', 'M400', '{"posx":null,"feed":null}'] },
  { name: 'offsets and center arcs', lines: ['G0 X1', 'G3 X0 Y1 I-1 J0 F600', 'G92 X2', '{"posx":null,"mpoy":null}'] },
  { name: 'tool and coolant', lines: ['T3 M6', 'S1200 M3 M8', '{"tool":null,"spe":null,"cof":null}', 'M5 M9'] },
  { name: 'setting gates and alarm', lines: ['{"xam":7}', '{"si":10}', '{"alrm":null}', '{"xvm":400}', '{"clr":null}'] },
  { name: 'realtime hold and flush', lines: ['G1 X30 F600', '!', '%', '~', '{"qr":null}'] },
  { name: 'runtime and report configuration', lines: ['{"rt":{"hb":-1}}', '{"rt":{"hb":2}}', '{"sr":{"posx":true,"stat":true}}', '{"sr":null}'] },
];

it.each(scenarios)('edge-next wire replies and state for $name', ({ lines }) => {
  const sim = enSim();
  const trace = lines.map(line => {
    sim.host.sendLine(line);
    sim.clock.advance(450);
    const { stat, hold, position, plannerAvailable } = sim.device.snapshot();
    return { line, replies: sim.host.take(), stat, hold, position: position.join(', '), plannerAvailable };
  });
  expect(trace).toMatchSnapshot();
});
