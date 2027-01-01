// Hand-authored layout for Aurelia Valley: road splines, farmland, landmark
// districts and points of interest. Everything here is original to KINGGRAY DRIVE.

import { FORD, riverCenterX } from './Geo.js';

export const ROAD_DEFS = [
  {
    id: 'kingsway',
    name: 'Kingsway Loop',
    kind: 'highway',
    surface: 'asphalt',
    points: [
      [430, 1010], [230, 1060], [20, 1040], [-150, 920], [-280, 750], [-350, 520],
      [-405, 230], [-430, -40], [-400, -300], [-270, -540], [-60, -720], [140, -780],
      [330, -740], [520, -620], [670, -500], [800, -250], [790, 80], [730, 440],
      [650, 720], [545, 900], [495, 952], [460, 984],
    ],
    closed: true,
    halfWidth: 4.9,
    blendWidth: 24,
    shoulderWidth: 1.6,
    step: 8,
    smoothRadius: 9,
    smoothPasses: 3,
    maxGrade: 0.085,
    priority: 3,
    bridgeHeight: 7.4,
    guardrails: true,
  },
  {
    id: 'alder-lane',
    name: "Alder's Lane",
    kind: 'lane',
    surface: 'asphalt',
    points: [
      [-402, 300], [-280, 335], [-155, 290], [-78, 175], [-68, 35],
      [-140, -72], [-285, -108], [-402, -58],
    ],
    closed: false,
    snapStart: 'kingsway',
    snapEnd: 'kingsway',
    halfWidth: 2.55,
    blendWidth: 14,
    shoulderWidth: 0.8,
    step: 6,
    smoothRadius: 7,
    smoothPasses: 3,
    maxGrade: 0.07,
    priority: 2,
    guardrails: false,
  },
  {
    id: 'old-mill-trail',
    name: 'Old Mill Trail',
    kind: 'dirt',
    surface: 'gravel',
    points: [
      [705, 595], [656, 650], [598, 690], [535, 690], [468, 676], [380, 635],
      [292, 575], [190, 522], [82, 486], [-28, 468], [-148, 420], [-268, 352],
    ],
    closed: false,
    snapStart: 'kingsway',
    snapEnd: 'alder-lane',
    halfWidth: 2.5,
    blendWidth: 13,
    shoulderWidth: 1.0,
    step: 6,
    smoothRadius: 7,
    smoothPasses: 3,
    maxGrade: 0.12,
    priority: 1,
    guardrails: false,
  },
  {
    id: 'ridgeline-pass',
    name: 'Ridgeline Pass',
    kind: 'pass',
    surface: 'asphalt',
    points: [
      [665, -492], [800, -480], [940, -472], [1080, -500], [1200, -570], [1292, -680],
      [1332, -810], [1322, -950], [1252, -1068], [1232, -1180], [1282, -1300], [1345, -1408],
    ],
    closed: false,
    snapStart: 'kingsway',
    halfWidth: 3.65,
    blendWidth: 42,
    shoulderWidth: 0.9,
    step: 7,
    smoothRadius: 18,
    smoothPasses: 5,
    maxGrade: 0.12,
    priority: 2,
    guardrails: true,
    mountainRoad: true,
  },
];

// Farmland parcels. w = size along local X, d = size along local Z, rot in radians.
export const FIELD_DEFS = [
  { id: 'westmere', name: 'Westmere Farm', cx: -612, cz: 150, w: 215, d: 365, rot: 0.06, kind: 'wheat' },
  { id: 'south-acre', name: 'South Acre', cx: -122, cz: 598, w: 218, d: 172, rot: -0.09, kind: 'plowed' },
  { id: 'east-acre', name: 'East Acre', cx: 156, cz: 325, w: 204, d: 150, rot: 0.24, kind: 'barley' },
  { id: 'lavender', name: 'Lavender Close', cx: -78, cz: -212, w: 180, d: 112, rot: -0.17, kind: 'lavender' },
];

export const FIELD_STYLE = {
  wheat: { base: 0xa68d47, alt: 0xc1a557, soil: 0x6e5a3d, stripe: 0.55, rowFreq: 11 },
  barley: { base: 0x8d9544, alt: 0xb5a957, soil: 0x66543b, stripe: 0.5, rowFreq: 10 },
  plowed: { base: 0x5c4838, alt: 0x6d5742, soil: 0x403328, stripe: 0.8, rowFreq: 8 },
  lavender: { base: 0x5f5a7e, alt: 0x8674ad, soil: 0x57613e, stripe: 0.85, rowFreq: 14 },
};

export function fieldAt(x, z) {
  for (let i = 0; i < FIELD_DEFS.length; i++) {
    const f = FIELD_DEFS[i];
    const dx = x - f.cx;
    const dz = z - f.cz;
    const c = Math.cos(f.rot);
    const s = Math.sin(f.rot);
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    if (Math.abs(lx) < f.w * 0.5 && Math.abs(lz) < f.d * 0.5) {
      return {
        field: f,
        lx,
        lz,
        u: lx / f.w + 0.5,
        v: lz / f.d + 0.5,
        edge: Math.max(Math.abs(lx) / (f.w * 0.5), Math.abs(lz) / (f.d * 0.5)),
      };
    }
  }
  return null;
}

export function insideAnyField(x, z, margin = 0) {
  for (let i = 0; i < FIELD_DEFS.length; i++) {
    const f = FIELD_DEFS[i];
    const dx = x - f.cx;
    const dz = z - f.cz;
    const c = Math.cos(f.rot);
    const s = Math.sin(f.rot);
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    if (Math.abs(lx) < f.w * 0.5 + margin && Math.abs(lz) < f.d * 0.5 + margin) return f;
  }
  return null;
}

export const VILLAGE = {
  name: "Alder's Rest",
  center: [-236, 112],
  radius: 300,
  innerRadius: 230,
};

export const DISTRICT = {
  alderRest: { x: -236, z: 112 },
  eagleRest: { x: 1345, z: -1408 },
  whisperPines: { x: 300, z: 650 },
  mirrorwaterBridge: { x: riverCenterX(1000), z: 1000 },
  oldMillFord: { x: FORD.x, z: FORD.z },
};

// Discovery points. Coordinates that depend on the road network are refined in World.
export const POIS = [
  { id: 'alder-rest', name: "Alder's Rest", subtitle: 'Hillside village & farmland', x: VILLAGE.center[0], z: VILLAGE.center[1], radius: 150, icon: 'village' },
  { id: 'mirrorwater', name: 'Mirrorwater Bridge', subtitle: 'Kingsway river crossing', x: DISTRICT.mirrorwaterBridge.x, z: DISTRICT.mirrorwaterBridge.z, radius: 95, icon: 'bridge' },
  { id: 'old-mill-ford', name: 'Old Mill Ford', subtitle: 'River crossing on the dirt trail', x: FORD.x, z: FORD.z, radius: 62, icon: 'ford' },
  { id: 'eagles-rest', name: "Eagle's Rest", subtitle: 'Ridgeline Pass overlook', x: 1345, z: -1408, radius: 85, icon: 'peak' },
  { id: 'whisper-pines', name: 'Whisper Pines', subtitle: 'Deep forest on the Old Mill Trail', x: 305, z: 640, radius: 105, icon: 'forest' },
];
