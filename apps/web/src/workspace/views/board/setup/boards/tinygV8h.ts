import type { SettingsFile } from '@synthetos/schema';
import { axis, axisModes, modes, motorKeys, power, shortNames, shortValues, spindleKeys } from '../roles/tinyg.ts';
import type { Input, Motor, SetupBoard } from '../types.ts';

function motor(n: number, x: number): Motor {
  return { id: 'motor'+n, name: 'Motor '+n, connector: 'M'+n, spot: [x,71], keys: motorKeys(n) };
}

function inputs(defs: SettingsFile): Input[] {
  return ['amax','amin','zmax','zmin','ymax','ymin','xmax','xmin'].map((id, index) => {
    const def = defs.inputs.find(input => input.id === id)!;
    const letter = id.charAt(0);
    const axis = letter.toUpperCase();
    const end = id.endsWith('min') ? 'min' : 'max';
    return {
      id, axis, end, name: axis+' '+end, spot: [-82 + index * 12.5, -76],
      pin: def.pin, key: def.function, ...(def.contact && { contact: def.contact }),
      probe: defs.probeAllowed?.includes(letter) === true,
    };
  });
}

export function v8Setup(defs: SettingsFile): SetupBoard | undefined {
  if (defs.dialect !== 'tinyg-en') return undefined;
  const contact = defs.probeContact?.token;
  return {
    id: 'tinyg-v8@8', power, modes, axisModes, shortNames, shortValues,
    // TinyG stepper_config.c uses 360 * mi / (sa * tr). sa reads back to
    // three places. stepper.c limits pulses to 90% of hardware.h FREQUENCY_DDA.
    driver: { angles:[1.8,0.9,0.45], outsideAngles:[1.8,0.9], reference:8,
      angleScale:1000, pulsesPerSecond:50000*0.9, limitSince:450.02 },
    motors: [motor(4,-32), motor(3,-10.6), motor(2,10.8), motor(1,32.4)],
    axes: [axis('X',0), axis('Y',1), axis('Z',2), axis('A',3,true)],
    inputs: inputs(defs), ...(contact && { probeContact: contact }),
    spindle: { id: 'spindle', outputs:['J6.5','J6.3'], name: 'Spindle', spot: [45,-74], keys: spindleKeys },
    coolant: { id: 'coolant', outputs:['J6.6'], name: 'Coolant', spot: [21,-76] },
  };
}
