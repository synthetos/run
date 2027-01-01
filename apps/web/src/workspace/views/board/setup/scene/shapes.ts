// Own shapes from the Board setup design. Dimensions in millimetres.
// Kind (0 box, 1 post), x, height, depth, width or lower radius,
// rise or upper radius, depth or rise, RGB, number of sides.
type Solid = [number, number, number, number, number, number, number, number, number, number, number];
interface Shape {
  scale: number;
  height: number;
  halfWidth: number;
  solids: Solid[];
}
export const shapes: Record<import('../types.ts').Part['kind'], Shape> = {
  motor: {
    scale: 1,
    height: 25,
    halfWidth: 9,
    solids: [
      [0, 0, 0, 0, 16.6, 2, 16.6, 196, 202, 208, 0],
      [0, 0, 2, 0, 16, 12, 16, 44, 48, 54, 0],
      [0, 0, 14, 0, 16.6, 2, 16.6, 196, 202, 208, 0],
      [1, 0, 16, 0, 4.4, 4.4, 0.8, 226, 230, 234, 28],
      [1, 0, 16.8, 0, 1.2, 1.2, 8, 230, 234, 238, 16],
      [1, -6.2, 16, -6.2, 0.9, 0.9, 0.3, 44, 48, 54, 12],
      [1, -6.2, 16, 6.2, 0.9, 0.9, 0.3, 44, 48, 54, 12],
      [1, 6.2, 16, -6.2, 0.9, 0.9, 0.3, 44, 48, 54, 12],
      [1, 6.2, 16, 6.2, 0.9, 0.9, 0.3, 44, 48, 54, 12],
    ],
  },
  switch: {
    scale: 0.62,
    height: 9,
    halfWidth: 7,
    solids: [
      [0, 0, 0, 0, 13, 7, 5, 44, 48, 54, 0],
      [0, -1, 7, 0, 1.6, 1.4, 1.8, 200, 60, 50, 0],
      [0, 0.5, 8.4, 0, 13, 0.5, 3.4, 196, 202, 208, 0],
      [0, -4.4, -2.4, 0, 0.7, 2.4, 2.4, 206, 172, 96, 0],
      [0, 0, -2.4, 0, 0.7, 2.4, 2.4, 206, 172, 96, 0],
      [0, 4.4, -2.4, 0, 0.7, 2.4, 2.4, 206, 172, 96, 0],
    ],
  },
  probe: {
    scale: 0.6,
    height: 4.2,
    halfWidth: 7.4,
    solids: [
      [1, 0, 0, 0, 7, 7, 3.4, 196, 202, 208, 28],
      [1, 0, 3.4, 0, 5.4, 5.4, 0.8, 206, 172, 96, 28],
    ],
  },
  spindle: {
    scale: 0.62,
    height: 26.6,
    halfWidth: 7.4,
    solids: [
      [1, 0, 0, 0, 1, 1, 6, 226, 230, 234, 14],
      [1, 0, 6, 0, 2.6, 4, 4, 206, 172, 96, 20],
      [1, 0, 10, 0, 7, 7, 15, 120, 130, 140, 28],
      [1, 0, 25, 0, 6, 6, 1.6, 44, 48, 54, 28],
    ],
  },
  coolant: {
    scale: 0.62,
    height: 20.6,
    halfWidth: 4,
    solids: [
      [1, 0, 0, 0, 1.2, 2.6, 7, 226, 120, 50, 18],
      [1, 0, 7, 0, 3.2, 2.5, 3.2, 70, 130, 200, 18],
      [1, 0, 10.4, 0, 3.2, 2.5, 3.2, 70, 130, 200, 18],
      [1, 0, 13.8, 0, 3.2, 2.5, 3.2, 70, 130, 200, 18],
      [1, 0, 17.2, 0, 3.2, 2.5, 3.2, 70, 130, 200, 18],
    ],
  },
};
