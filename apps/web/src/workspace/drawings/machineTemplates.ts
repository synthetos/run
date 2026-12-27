import type { Drawing } from './drawingPrimitives.ts';
import type { V3 } from './projection.ts';

export const BUILDERS: Readonly<Record<string, (d: Drawing) => void>> = {
  xcarve(d) {
    const W = 860;
    const D = 820;
    for (const x of [0, W - 40]) d.extrusion('y', [x, 0, 18], { length: D, width: 40, height: 40 }, { slotCount: 2 });
    d.box([0, -12, 0], [W, 0, 70]);
    d.box([0, D, 0], [W, D + 12, 70]);
    d.box([40, 20, 18], [W - 40, D - 20, 36], 'bed', { grid: 70 });
    const gy = 360;
    for (const x of [-14, W]) {
      d.box([x, gy - 50, 40], [x + 14, gy + 80, 230]);
      d.lines([[x + (x < 0 ? 0 : 14), gy - 30, 70], [x + (x < 0 ? 0 : 14), gy + 60, 70]], 'detail faint');
    }
    d.extrusion('x', [0, gy, 170], { length: W, width: 40, height: 60 }, { slotCount: 2 });
    d.extrusion('x', [0, gy, 120], { length: W, width: 40, height: 40 }, { slotCount: 1 });
    d.stepper([-14, gy + 20, 205], '-x');
    d.stepper([W + 14, gy + 20, 205], 'x');
    d.box([370, gy - 28, 110], [490, gy, 240]);
    d.box([395, gy - 64, 120], [465, gy - 28, 220]);
    d.stepper([430, gy - 46, 240], 'z');
    d.router(430, gy - 100, 70);
    for (let k = 0; k < 9; k++) d.box([560 + k * 30, gy + 30, 236], [588 + k * 30, gy + 60, 252], 'dark');
  },
  shapeoko(d) {
    const W = 820;
    const D = 820;
    for (const x of [0, W - 60]) d.box([x, 0, 0], [x + 60, D, 90], 'part', { slots: 'y', slotCount: 2 });
    d.box([-10, -14, 0], [W + 10, 0, 110]);
    d.box([-10, D, 0], [W + 10, D + 14, 110]);
    d.box([60, 10, 0], [W - 60, D - 10, 40], 'bed', { tslots: { axis: 'x', count: 6 } });
    const gy = 380;
    for (const x of [-16, W]) d.box([x, gy - 70, 70], [x + 16, gy + 110, 330]);
    d.box([0, gy, 210], [W, gy + 90, 320], 'part', { slots: 'x', slotCount: 3 });
    d.stepper([-16, gy + 30, 270], '-x');
    d.stepper([W + 16, gy + 30, 270], 'x');
    d.box([340, gy - 34, 170], [480, gy, 340]);
    d.box([360, gy - 80, 150], [460, gy - 34, 310]);
    d.stepper([410, gy - 57, 340], 'z');
    d.router(410, gy - 116, 72);
  },
  lead(d) {
    const W = 820;
    const D = 820;
    for (const x of [0, W - 80]) d.box([x, 0, 0], [x + 80, D, 40], 'part', { slots: 'y', slotCount: 3 });
    d.extrusion('x', [80, 0, 0], { length: W - 160, width: 40, height: 40 }, { slotCount: 1 });
    d.extrusion('x', [80, D - 40, 0], { length: W - 160, width: 40, height: 40 }, { slotCount: 1 });
    d.box([80, 40, 0], [W - 80, D - 40, 22], 'bed', { grid: 80 });
    for (const x of [40, W - 40]) {
      d.cyl('y', [x, 0, 54], { radius: 4, length: D }, { bias: 50 });
      d.stepper([x, -48, 54], '-y');
    }
    const gy = 400;
    for (const x of [-10, W - 90]) d.box([x, gy - 60, 40], [x + 100, gy + 60, 60]);
    for (const x of [-10, W]) d.box([x, gy - 60, 60], [x + 10, gy + 60, 240]);
    d.box([0, gy, 150], [W, gy + 40, 230], 'part', { slots: 'x', slotCount: 3 });
    d.cyl('x', [0, gy - 6, 190], { radius: 4, length: W }, { bias: -5 });
    d.stepper([W + 10, gy + 20, 190], 'x');
    d.box([360, gy - 40, 130], [460, gy - 6, 250]);
    d.box([380, gy - 80, 120], [440, gy - 40, 230]);
    d.stepper([410, gy - 60, 250], 'z');
    d.router(410, gy - 116, 60);
  },
  workbee(d) {
    const W = 820;
    const D = 820;
    for (const x of [0, W - 40]) {
      d.extrusion('y', [x, 0, 70], { length: D, width: 40, height: 80 }, { slotCount: 3 });
      for (const y of [30, D - 70]) d.box([x, y, 0], [x + 40, y + 40, 70]);
    }
    d.box([30, 20, 0], [W - 30, D - 20, 24], 'bed', { grid: 100 });
    for (const x of [20, W - 20]) {
      d.cyl('y', [x, 0, 165], { radius: 4, length: D }, { bias: 40 });
      d.stepper([x, -48, 165], '-y');
    }
    const gy = 400;
    for (const x of [-16, W]) {
      d.box([x, gy - 90, 120], [x + 16, gy + 90, 420]);
      d.lines([[x + (x < 0 ? 0 : 16), gy - 60, 380], [x + (x < 0 ? 0 : 16), gy + 60, 380]], 'detail faint');
    }
    d.extrusion('x', [0, gy, 340], { length: W, width: 40, height: 80 }, { slotCount: 3 });
    d.extrusion('x', [0, gy, 240], { length: W, width: 40, height: 80 }, { slotCount: 3 });
    d.cyl('x', [0, gy - 6, 330], { radius: 4, length: W }, { bias: -5 });
    d.stepper([W + 16, gy + 20, 330], 'x');
    d.box([350, gy - 40, 210], [470, gy - 6, 400]);
    d.box([370, gy - 90, 170], [450, gy - 40, 340]);
    d.stepper([410, gy - 65, 400], 'z');
    d.router(410, gy - 124, 100);
  },
  router6040(d) {
    const W = 560;
    const D = 860;
    d.box([0, 0, 0], [W, D, 70]);
    d.stepper([W / 2, D + 2, 35], 'y');
    d.box([30, 160, 70], [W - 30, 640, 110], 'bed', { tslots: { axis: 'y', count: 5 } });
    const gy = 380;
    for (const x of [-30, W]) {
      d.box([x, gy - 150, 0], [x + 30, gy + 120, 380]);
      d.lines([[x + (x < 0 ? 0 : 30), gy - 150, 120], [x + (x < 0 ? 0 : 30), gy - 80, 380]], 'detail faint');
    }
    d.box([-30, gy, 290], [W + 30, gy + 110, 420], 'part', { slots: 'x', slotCount: 2 });
    d.stepper([W + 30, gy + 55, 355], 'x');
    d.box([200, gy - 44, 250], [360, gy, 440]);
    d.box([225, gy - 100, 200], [335, gy - 44, 380]);
    d.stepper([280, gy - 72, 380], 'z');
    d.router(280, gy - 150, 130, 'spindle');
  },
  custom(d) {
    const W = 820;
    const D = 820;
    const ghost = (from: V3, to: V3): void => {
      d.box(from, to, 'ghost');
    };
    for (const x of [0, W - 40]) ghost([x, 0, 0], [x + 40, D, 50]);
    ghost([40, 20, 0], [W - 40, D - 20, 24]);
    const gy = 400;
    for (const x of [-14, W]) ghost([x, gy - 60, 50], [x + 14, gy + 80, 250]);
    ghost([0, gy, 170], [W, gy + 40, 240]);
    ghost([370, gy - 40, 130], [470, gy, 280]);
    d.lines([[0, -60, 0], [W, -60, 0]], 'dim');
    d.lines([[W + 70, 0, 0], [W + 70, D, 0]], 'dim');
    d.lines([[W + 70, D, 0], [W + 70, D, 260]], 'dim');
    d.lines([[0, -75, 0], [0, -45, 0]], 'dim');
    d.lines([[W, -75, 0], [W, -45, 0]], 'dim');
    d.cyl('z', [420, gy - 80, 60], { radius: 30, length: 120, tone: 'ghost' });
  },
};

export interface MachineTemplate {
  readonly id: string;
  readonly name: string;
  readonly drive: 'belt' | 'screw' | 'any';
  readonly blurb: string;
  readonly size: string;
  readonly note: string;
  readonly travel: { readonly x: number; readonly y: number; readonly z: number };
}

/** The catalogue (examples until each has a sourced revision; WORKSPACE_FEATURES "Machine profile"). */
export const CATALOGUE: readonly MachineTemplate[] = [
  { id: 'xcarve', name: 'X-Carve', drive: 'belt', blurb: 'Belt-driven gantry on wide aluminium rails. Pick your size and mechanical revision.', size: '500 mm and 1000 mm frames', note: 'Usually a GRBL controller: conversion to TinyG needs wiring review', travel: { x: 750, y: 750, z: 65 } },
  { id: 'shapeoko', name: 'Shapeoko', drive: 'belt', blurb: 'Rigid desktop router with a deep X beam and hybrid table.', size: 'Standard, XL and XXL footprints', note: 'Ships with its own controller: conversion required', travel: { x: 425, y: 425, z: 75 } },
  { id: 'lead', name: 'OpenBuilds LEAD', drive: 'screw', blurb: 'Lead screws on all axes, framed in C-beam extrusion.', size: '1010 and 1515', note: 'Kit build: record your own motors and screws', travel: { x: 730, y: 810, z: 90 } },
  { id: 'workbee', name: 'OpenBuilds WorkBee', drive: 'screw', blurb: 'Tall gantry plates, raised rails and a generous Z travel.', size: '1010 to 1510', note: 'Kit build: record your own motors and screws', travel: { x: 775, y: 800, z: 120 } },
  { id: 'router6040', name: '3040 / 6040 router', drive: 'screw', blurb: 'Fixed gantry, moving T-slot table, ball screws and a water-cooled spindle.', size: '3040, 4060 and 6040 frames', note: 'Many electronics variants: verify before configuring', travel: { x: 600, y: 400, z: 80 } },
  { id: 'custom', name: 'Custom machine', drive: 'any', blurb: 'Start from a blank sheet. Describe the axes, drives and travel you built.', size: 'Any size', note: 'Every value is yours to measure and record', travel: { x: 500, y: 500, z: 80 } },
];
