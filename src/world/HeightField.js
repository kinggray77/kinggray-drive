// Analytic raw terrain for Aurelia Valley: rolling meadows, ridged mountain
// ranges ringing the valley, and a carved river with a shallow ford.
// Road flattening is layered on top by TerrainSampler / RoadNetwork.

import { SimplexNoise, fbm, ridged } from './Noise.js';
import {
  WORLD, FORD, clamp, lerp, smoothstep, saturate,
  riverCenterX, riverHalfWidth, valleyShiftX, riverProximity,
} from './Geo.js';

const TERRAIN_SEED = 0x4b47; // "KG"
const nMacro = new SimplexNoise(TERRAIN_SEED);
const nDetail = new SimplexNoise(TERRAIN_SEED ^ 0x51f3);
const nMountain = new SimplexNoise(TERRAIN_SEED ^ 0x9e37);
const nRidge = new SimplexNoise(TERRAIN_SEED ^ 0x7a11);

// Shared terrain shaping mask: 0 in the open valley, 1 on the high ranges.
export function mountainMask(x, z) {
  const vx = x - valleyShiftX(z);
  const dx = vx / 1520;
  const dz = (z - 140) / 1280;
  let d = Math.sqrt(dx * dx + dz * dz);
  // Add a little natural irregularity so the range line is not a clean ellipse.
  d += fbm(nMacro, x * 0.00042 + 9.1, z * 0.00042 - 3.7, 3) * 0.085;
  return smoothstep(0.56, 1.08, d);
}

// Raw terrain without any road flattening. Includes the carved river channel.
export function rawHeight(x, z) {
  // --- Rolling valley floor -------------------------------------------------
  const rolling = 13 + fbm(nMacro, x * 0.00068 + 3.1, z * 0.00068 - 7.2, 4) * 22
    + fbm(nDetail, x * 0.0024 - 1.4, z * 0.0024 + 5.3, 3) * 5.2;
  let h = 41.5 + rolling;

  // Gentle meadow swells in the open valley.
  const swell = fbm(nDetail, x * 0.0042 + 21.0, z * 0.0042 - 14.0, 3);
  h += swell * 2.4;

  // --- Mountain ranges -------------------------------------------------------
  const mask = mountainMask(x, z);
  if (mask > 0.0001) {
    // Broad massifs at ~3 km wavelength keep slopes drivable, while secondary
    // ridges and high-frequency crags supply the dramatic mountain silhouette.
    const wx = x * 0.00036 + 11.3;
    const wz = z * 0.00036 - 4.2;
    const r1 = ridged(nMountain, wx, wz, 4, 2.06, 0.5);
    const r2 = ridged(nRidge, x * 0.00105 + 2.1, z * 0.00105 - 6.7, 4, 2.07, 0.5);
    const range = 22 + Math.pow(r1, 1.22) * 350 + Math.pow(r2, 1.65) * 88;
    const massif = (fbm(nMountain, x * 0.0008 - 2.2, z * 0.0008 + 7.7, 3) * 0.5 + 0.5);
    h += mask * (range + massif * 68);
    // Rocky shoulder outcrops and strata near the foothills.
    h += mask * mask * ridged(nRidge, x * 0.0048, z * 0.0048, 3) * 11;
  }

  // --- River floodplain and channel ------------------------------------------
  const prox = riverProximity(x, z);
  if (prox.active > 0.0005) {
    const hw = prox.halfWidth;
    const outerPlain = hw * 8.2;
    if (prox.dist < outerPlain) {
      // A gentle alluvial plain (≈26–33 m) falls toward the river before the
      // actual channel is cut. This keeps river banks realistic and drivable.
      const plain = WORLD.waterLevel + 2.15 + smoothstep(hw * 0.9, hw * 6.4, prox.dist) * 5.2
        + fbm(nDetail, x * 0.008 + 3.3, z * 0.008 - 1.1, 2) * 0.55;
      const pw = prox.active * (1 - smoothstep(hw * 3.4, outerPlain, prox.dist));
      h = lerp(h, Math.min(h, plain), pw);
    }
    const channelOuter = hw * 2.9;
    if (prox.dist < channelOuter) {
      // Raised riverbed around the ford so the trail can wade across.
      const fdx = (x - FORD.x) / FORD.rx;
      const fdz = (z - FORD.z) / FORD.rz;
      const fw = 1 - smoothstep(0.12, 1.02, Math.sqrt(fdx * fdx + fdz * fdz));
      const bed = WORLD.waterLevel - 2.55 + fw * 2.25;
      const t = 1 - smoothstep(hw * 0.42, channelOuter, prox.dist);
      h = lerp(h, bed, prox.active * t);
    }
  }

  return h;
}

export function rawSlope(x, z, eps = 2.0) {
  const hx = rawHeight(x + eps, z) - rawHeight(x - eps, z);
  const hz = rawHeight(x, z + eps) - rawHeight(x, z - eps);
  return Math.sqrt(hx * hx + hz * hz) / (2 * eps);
}

// Approximate forest density 0..1 derived from elevation, slope and large-scale
// moisture patches. Used by both scatter generation and terrain colouring.
export function forestDensity(x, z, h, slope) {
  if (h > 385) return 0;
  const altFade = 1 - smoothstep(285, 380, h);
  const slopeFade = 1 - smoothstep(0.72, 1.18, slope);
  // Coppice patches: large groves separated by genuinely open meadows.
  const patch = fbm(nDetail, x * 0.00145 + 5.7, z * 0.00145 - 2.2, 3) * 0.5 + 0.5;
  const mask = mountainMask(x, z);
  // Foothill forest belt wrapping the valley, thinning on the highest slopes.
  const belt = smoothstep(0.04, 0.42, mask) * (1 - smoothstep(0.86, 1.0, mask) * 0.55);
  let d = smoothstep(0.55, 0.7, patch) * 0.62 + belt * 0.42;
  // Whisper Pines: dense, distinctive woodland east of the village.
  const wpx = (x - 345) / 170;
  const wpz = (z - 665) / 175;
  d += Math.exp(-(wpx * wpx + wpz * wpz)) * 0.8;
  // Riverside tree line.
  const prox = riverProximity(x, z);
  d += 0.1 * prox.active * (1 - smoothstep(prox.halfWidth * 1.7, prox.halfWidth * 4.6, prox.dist));
  // Wind-swept clearings around the start straight and the pass foot.
  const csx = (x + 326) / 150;
  const csz = (z - 611) / 170;
  d *= 0.35 + 0.65 * smoothstep(0.35, 1.0, Math.sqrt(csx * csx + csz * csz));
  return saturate(d * altFade * slopeFade);
}

// Camera/visual-only convenience helpers --------------------------------------------------
export function terrainNoiseValue(x, z) {
  return fbm(nDetail, x * 0.013 + 2.2, z * 0.013 - 8.8, 3);
}

export const terrainInternals = { nMacro, nDetail, nMountain, nRidge };
