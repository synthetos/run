import type { BoardPicture, Connector, Terminal } from './types.ts';

const header = (id: string, label: string, start: number[], names: string[]): Connector => ({
  id, label, above: true,
  pins: start.map((x, i): Terminal => ({
    ref: id + '.' + (6 - i), name: names[i]!, x, y: 104, hit: [x - 28, 14, 56, 158],
  })),
});

function motor(n: number, first: number): Connector {
  const id = 'M' + n;
  // Click target on the rendered driver, aligned to the connector in this picture.
  return {
    id, label: 'Motor ' + n, above: false, motor: n, coils: ['one coil', 'other coil'], axisKey: n + 'ma',
    driver: [first + 33, 806, 134, 260],
    pins: ['A1', 'A2', 'B1', 'B2'].map((name, i): Terminal => {
      const x = first + 61 * i;
      return { ref: id + '.' + (i + 1), name, x, y: 1383, hit: [x - 29, 1305, 58, 212] };
    }),
  };
}

export const exampleName = 'TinyG v8';
export const hardwareName = (family: string, hv: number | string) =>
  family === 'tinyg' ? 'TinyG v' + hv : undefined;

export const v8: BoardPicture = {
  model: {
    geometry: new URL("./tinygV8h.model.bin", import.meta.url).href,
    parts: new URL("./tinygV8h.model.json", import.meta.url).href,
    pixelsPerMm: 15.37, shift:[82.71,1.55,80.8], screwHeight:9.8, motorOffset:80,
  },
  id: 'tinyg-v8@8', label: 'TinyG v8h',
  fact: 'This is a v8h. Your board reports version 8, which can also be v8d to v8g.',
  image: new URL('./tinyg-v8h-top.webp', import.meta.url).href,
  width: 1750, height: 1582, outline: [120, 10, 1620, 1562],
  motorNote: 'A1 A2 B1 B2, as printed on the board. A1 and A2 are one coil, B1 and B2 the other.',
  connectors: [
    header('J8', 'Z and A switches', [527,586,644,703,761,820], ['Amax','Amin','Zmax','Zmin','3.3v','GND']),
    header('J7', 'X and Y switches', [879,937,996,1055,1113,1172], ['Ymax','Ymin','Xmax','Xmin','3.3v','GND']),
    header('J6', 'Spindle, coolant', [1251,1310,1368,1427,1485,1544], ['Cool','PWM','Sdir','Spin','3.3v','GND']),
    motor(4,315), motor(3,655), motor(2,986), motor(1,1323),
    { id: 'J1', label: 'Power', vertical: true, above: false, pins: [
      { ref: 'J1.1', name: 'GND', x: 1650, y: 1341, hit: [1576,1304,134,74] },
      { ref: 'J1.2', name: '+Vmot', x: 1650, y: 1418, hit: [1576,1381,134,74] },
    ] },
  ],
};
