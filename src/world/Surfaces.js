// Shared surface definitions used by vehicle physics, FX, audio and the HUD.
// grip: peak tyre friction coefficient; drag: extra rolling resistance (m/s²-ish scale).

export const SURFACES = {
  asphalt: { label: 'Asphalt', grip: 1.02, roll: 0.010, dust: 'smoke', skid: true, rough: 0.15, speedNoise: 0.25 },
  gravel: { label: 'Gravel', grip: 0.70, roll: 0.026, dust: 'dust', skid: true, rough: 0.65, speedNoise: 0.7 },
  dirt: { label: 'Dirt', grip: 0.66, roll: 0.024, dust: 'dust', skid: true, rough: 0.5, speedNoise: 0.6 },
  grass: { label: 'Grassland', grip: 0.54, roll: 0.042, dust: 'dust', skid: false, rough: 0.6, speedNoise: 0.65 },
  mud: { label: 'Mud', grip: 0.43, roll: 0.068, dust: 'mud', skid: false, rough: 0.4, speedNoise: 0.35 },
  rock: { label: 'Rocky ground', grip: 0.65, roll: 0.032, dust: 'dust', skid: false, rough: 1.0, speedNoise: 0.9 },
  water: { label: 'Water crossing', grip: 0.38, roll: 0.105, dust: 'spray', skid: false, rough: 0.2, speedNoise: 0.3 },
};

export function surfaceInfo(key) {
  return SURFACES[key] || SURFACES.asphalt;
}
