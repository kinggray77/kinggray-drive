// Quadtree-streamed terrain with per-leaf LOD, skirt stitching, cache + eviction,
// time-sliced generation and procedurally painted vertex colours (biomes, farms,
// river banks, rock strata, snow caps and road shoulders).

import * as THREE from 'three';
import { WORLD, FORD, clamp, lerp, smoothstep, riverProximity } from './Geo.js';
import { rawSlope, forestDensity } from './HeightField.js';
import { fbm } from './Noise.js';
import { terrainInternals } from './HeightField.js';
import { fieldAt, FIELD_STYLE } from './WorldLayout.js';
import { makeDetailTexture } from '../render/Textures.js';

const nCol = terrainInternals.nDetail;
const hex3 = (hex) => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
const mix3 = (out, b, t) => {
  out[0] += (b[0] - out[0]) * t;
  out[1] += (b[1] - out[1]) * t;
  out[2] += (b[2] - out[2]) * t;
};

const GRASS_LUSH = hex3(0x4a7a2d);
const GRASS_SUN = hex3(0x7ea23f);
const GRASS_DRY = hex3(0xa59c5c);
const FOREST_FLOOR = hex3(0x36572a);
const ROCK_A = hex3(0x6f675d);
const ROCK_B = hex3(0x9b9183);
const ROCK_DARK = hex3(0x4c4742);
const SNOW = hex3(0xe6edf3);
const SAND = hex3(0xa59472);
const RIVERBED = hex3(0x3c4a45);
const SHOULDER_ASPHALT = hex3(0x8a8172);
const SHOULDER_GRAVEL = hex3(0x86765c);
const PEAK_ROCK = hex3(0x7d756b);

// Field colours converted to linear RGB.
const FIELD_COLORS = {};
for (const [k, v] of Object.entries(FIELD_STYLE)) {
  FIELD_COLORS[k] = { base: hex3(v.base), alt: hex3(v.alt), soil: hex3(v.soil), rowFreq: v.rowFreq };
}

const tmpCol = [0, 0, 0];

function terrainColor(x, z, h, slope, roadDist, roadHalf, roadIsBridge, roadIsDirt, out) {
  // --- Meadow base ----------------------------------------------------------
  const nm = fbm(nCol, x * 0.0021 + 1.7, z * 0.0021 - 4.3, 2);
  const nf = Math.sin(x * 0.085 + Math.sin(z * 0.06) * 2.1) * Math.sin(z * 0.075 + x * 0.013);
  const t = clamp(0.48 + nm * 0.6 + nf * 0.07, 0, 1);
  out[0] = GRASS_LUSH[0] + (GRASS_SUN[0] - GRASS_LUSH[0]) * t;
  out[1] = GRASS_LUSH[1] + (GRASS_SUN[1] - GRASS_LUSH[1]) * t;
  out[2] = GRASS_LUSH[2] + (GRASS_SUN[2] - GRASS_LUSH[2]) * t;
  const dry = Math.max(0, Math.min(1, 0.5 + Math.sin(x * 0.004 + 2.0) * Math.sin(z * 0.0035 - 1.0) * 0.7 + nm * 0.35));
  mix3(out, GRASS_DRY, dry * dry * 0.3);

  // --- Forest floor ---------------------------------------------------------
  const fd = forestDensity(x, z, h, slope);
  mix3(out, FOREST_FLOOR, fd * 0.58);

  // --- Farmland -------------------------------------------------------------
  const fld = fieldAt(x, z);
  if (fld) {
    const fc = FIELD_COLORS[fld.field.kind];
    const wave = Math.sin(fld.lx * fc.rowFreq + Math.sin(fld.lz * 0.045) * 1.3);
    const stripe = smoothstep(-0.25, 0.35, wave);
    tmpCol[0] = fc.base[0] + (fc.alt[0] - fc.base[0]) * stripe;
    tmpCol[1] = fc.base[1] + (fc.alt[1] - fc.base[1]) * stripe;
    tmpCol[2] = fc.base[2] + (fc.alt[2] - fc.base[2]) * stripe;
    // Soft soil margin and headland tracks.
    const edge = smoothstep(0.9, 0.995, fld.edge);
    tmpCol[0] += (fc.soil[0] - tmpCol[0]) * edge;
    tmpCol[1] += (fc.soil[1] - tmpCol[1]) * edge;
    tmpCol[2] += (fc.soil[2] - tmpCol[2]) * edge;
    mix3(out, tmpCol, 0.86);
  }

  // --- Rock & snow ----------------------------------------------------------
  const rn = fbm(nCol, x * 0.0062 + 7.1, z * 0.0062 - 3.3, 2);
  const slopeW = smoothstep(0.46, 0.88, slope + rn * 0.07);
  const altW = smoothstep(205, 295, h + rn * 26) * 0.88;
  const rockW = Math.max(slopeW, altW);
  if (rockW > 0.002) {
    const rt = clamp(0.5 + rn * 0.75, 0, 1);
    tmpCol[0] = ROCK_A[0] + (ROCK_B[0] - ROCK_A[0]) * rt + (ROCK_DARK[0] - ROCK_A[0]) * (1 - rt) * 0.25;
    tmpCol[1] = ROCK_A[1] + (ROCK_B[1] - ROCK_A[1]) * rt + (ROCK_DARK[1] - ROCK_A[1]) * (1 - rt) * 0.25;
    tmpCol[2] = ROCK_A[2] + (ROCK_B[2] - ROCK_A[2]) * rt + (ROCK_DARK[2] - ROCK_A[2]) * (1 - rt) * 0.25;
    mix3(out, tmpCol, rockW);
  }
  const snowW = smoothstep(305, 352, h + rn * 32) * (1 - smoothstep(0.78, 1.2, slope));
  if (snowW > 0.002) mix3(out, SNOW, snowW * 0.93);

  // --- River banks ----------------------------------------------------------
  const prox = riverProximity(x, z);
  if (prox.active > 0.02) {
    const bank = prox.active * (1 - smoothstep(prox.halfWidth * 1.02, prox.halfWidth * 2.5, prox.dist));
    if (bank > 0.001) mix3(out, SAND, bank * 0.8);
    const wet = prox.active * smoothstep(WORLD.waterLevel + 0.65, WORLD.waterLevel - 0.35, h);
    if (wet > 0.001) mix3(out, RIVERBED, wet * 0.92);
  }

  // --- Road shoulders -------------------------------------------------------
  if (roadHalf > 0 && !roadIsBridge) {
    const shoulder = 1 - smoothstep(roadHalf + 0.6, roadHalf + (roadIsDirt ? 2.8 : 4.4), roadDist);
    if (shoulder > 0.002) {
      const sc = roadIsDirt ? SHOULDER_GRAVEL : SHOULDER_ASPHALT;
      mix3(out, sc, shoulder * (roadIsDirt ? 0.85 : 0.7));
    }
  }
}

export class Terrain {
  constructor(scene, sampler, settings, renderer) {
    this.scene = scene;
    this.sampler = sampler;
    this.settings = settings;
    this.renderer = renderer;
    this.root = new THREE.Group();
    this.root.name = 'terrain';
    scene.add(this.root);

    this.maxAniso = renderer ? renderer.maxAnisotropy : 1;
    this.detailTex = makeDetailTexture(Math.min(4, this.maxAniso));
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: this.detailTex,
      roughness: 0.95,
      metalness: 0.0,
      envMapIntensity: 0.25,
    });
    this.material.name = 'terrain';

    this.maxLevel = 6;
    this.res = 12;
    this.splitK = 1.9;
    this.viewDistance = 1200;
    this.cache = new Map(); // key -> { geometry, minY, maxY }
    this.maxCache = 150;
    this.active = new Map(); // key -> mesh
    this.queue = [];
    this.lastCam = new THREE.Vector3(1e9, 0, 0);
    this.rebuildTimer = 0;
    this.lastLeafList = [];
    this._ti = { h: 0, raw: 0, hit: null, roadWeight: 0, dist: Infinity };
    this.builtCount = 0;
    this.buildMs = 0;
    this.frameBudgetMs = 6;
    this.enabled = true;
    this.wetness = 0;

    this.applyQuality(true);
  }

  applyQuality(force = false) {
    const s = this.settings;
    const detail = clamp(s.get('terrainDetail') | 0, 0, 4);
    const resTable = [8, 10, 12, 16, 20];
    const splitTable = [1.32, 1.55, 1.85, 2.25, 2.7];
    const res = resTable[detail];
    const splitK = splitTable[detail];
    this.viewDistance = s.get('viewDistance') || 1000;
    // Near-field chunk resolution for collision/road shoulders uses terrainDetail.
    this.sampler.nearDetail = detail;
    const aniso = Math.min(this.maxAniso, [1, 2, 4, 8, 8][s.get('textureQuality') || 0] || 1);
    if (this.detailTex.anisotropy !== aniso) {
      this.detailTex.anisotropy = aniso;
      this.detailTex.needsUpdate = true;
    }
    const changed = force || res !== this.res;
    this.res = res;
    this.splitK = splitK;
    if (changed) {
      this.clearAll();
    }
    this.lastCam.set(1e9, 0, 0);
    return changed;
  }

  clearAll() {
    for (const mesh of this.active.values()) this.root.remove(mesh);
    this.active.clear();
    for (const entry of this.cache.values()) entry.geometry.dispose();
    this.cache.clear();
    this.queue.length = 0;
  }

  _key(level, ix, iz) {
    return `${level}:${ix}:${iz}:${this.res}`;
  }

  _selectLeaves(cam) {
    const leaves = [];
    const K = this.splitK;
    const maxLevel = this.maxLevel;
    const maxD = this.viewDistance;
    const visit = (level, ix, iz) => {
      const size = WORLD.size / (1 << level);
      const x0 = -WORLD.half + ix * size;
      const z0 = -WORLD.half + iz * size;
      const dx = cam.x < x0 ? x0 - cam.x : cam.x > x0 + size ? cam.x - (x0 + size) : 0;
      const dz = cam.z < z0 ? z0 - cam.z : cam.z > z0 + size ? cam.z - (z0 + size) : 0;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist > maxD) return;
      if (level < maxLevel && dist < size * K) {
        const half = size * 0.5;
        const n = 1 << (level + 1);
        const cx = ix * 2, cz = iz * 2;
        visit(level + 1, cx, cz);
        visit(level + 1, cx + 1, cz);
        visit(level + 1, cx, cz + 1);
        visit(level + 1, cx + 1, cz + 1);
      } else {
        const cx = x0 + size * 0.5, cz = z0 + size * 0.5;
        const cdist = Math.hypot(cx - cam.x, cz - cam.z);
        leaves.push({ level, ix, iz, size, x0, z0, dist, cdist, key: this._key(level, ix, iz) });
      }
    };
    visit(0, 0, 0);
    leaves.sort((a, b) => a.dist - b.dist);
    return leaves;
  }

  // Recompute active leaves, schedule missing geometry and retire old ones.
  updateSelection(cam, force = false) {
    const moved2 = (cam.x - this.lastCam.x) ** 2 + (cam.z - this.lastCam.z) ** 2;
    if (!force && moved2 < 64 && this.queue.length === 0) return;
    this.lastCam.copy(cam);
    const leaves = this._selectLeaves(cam);
    const keep = new Set();
    for (const leaf of leaves) keep.add(leaf.key);
    for (const [key, mesh] of this.active) {
      if (!keep.has(key)) {
        this.root.remove(mesh);
        this.active.delete(key);
      }
    }
    const missing = [];
    for (const leaf of leaves) {
      if (!this.active.has(leaf.key)) missing.push(leaf);
    }
    missing.sort((a, b) => a.dist - b.dist);
    this.queue = missing;
    this.lastLeafList = leaves;
  }

  _sampleBuild(leaf) {
    const { level, ix, iz, x0, z0, size } = leaf;
    const N = this.res;
    const G = N + 1;
    const step = size / N;
    const count = G * G;
    const hs = new Float32Array(count);
    const rDist = new Float32Array(count);
    const rHalf = new Float32Array(count);
    const rBridge = new Uint8Array(count);
    const rDirt = new Uint8Array(count);
    const ti = this._ti;
    const sampler = this.sampler;
    const skipDetail = size >= 1500;

    for (let j = 0; j < G; j++) {
      const z = z0 + j * step;
      for (let i = 0; i < G; i++) {
        const x = x0 + i * step;
        const idx = j * G + i;
        if (skipDetail) {
          // Far coarse LOD: raw terrain only (no roads blend needed at 2 km+).
          hs[idx] = sampler.raw(x, z);
          rDist[idx] = Infinity;
          rHalf[idx] = 0;
        } else {
          sampler.terrainInfo(x, z, ti);
          hs[idx] = ti.h;
          const hit = ti.hit;
          if (hit) {
            rDist[idx] = ti.dist;
            rHalf[idx] = hit.seg.halfWidth;
            rBridge[idx] = hit.seg.bridge ? 1 : 0;
            rDirt[idx] = hit.seg.surface !== 'asphalt' ? 1 : 0;
          } else {
            rDist[idx] = Infinity;
            rHalf[idx] = 0;
          }
        }
      }
    }

    const skirtDepth = Math.max(2.0, size * 0.02 + step * 1.5);
    const vertCount = count + 4 * G;
    const pos = new Float32Array(vertCount * 3);
    const nor = new Float32Array(vertCount * 3);
    const col = new Float32Array(vertCount * 3);
    const uv = new Float32Array(vertCount * 2);
    const out = [1, 1, 1];
    const nm = (x, z) => fbm(nCol, x * 0.0021 + 1.7, z * 0.0021 - 4.3, 2);

    for (let j = 0; j < G; j++) {
      const z = z0 + j * step;
      for (let i = 0; i < G; i++) {
        const x = x0 + i * step;
        const idx = j * G + i;
        const h = hs[idx];
        const hl = hs[j * G + Math.max(0, i - 1)];
        const hr = hs[j * G + Math.min(N, i + 1)];
        const hn = hs[Math.max(0, j - 1) * G + i];
        const hso = hs[Math.min(N, j + 1) * G + i];
        // One-sided differences at the borders, centred in the interior.
        const dhdx = i === 0 ? (hs[j * G + 1] - h) / step : i === N ? (h - hs[j * G + N - 1]) / step : (hr - hl) / (2 * step);
        const dhdz = j === 0 ? (hs[G + i] - h) / step : j === N ? (h - hs[(N - 1) * G + i]) / step : (hso - hn) / (2 * step);
        let nx = -dhdx, ny = 1, nz = -dhdz;
        const nl = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
        nx *= nl; ny *= nl; nz *= nl;
        const p = idx * 3;
        pos[p] = x; pos[p + 1] = h; pos[p + 2] = z;
        nor[p] = nx; nor[p + 1] = ny; nor[p + 2] = nz;
        uv[idx * 2] = x / 18; uv[idx * 2 + 1] = z / 18;
        if (skipDetail) {
          // Cheap far palette: meadow→rock→snow by altitude.
          const rockW = smoothstep(210, 300, h);
          const snowW = smoothstep(310, 355, h + Math.sin(x * 0.01 + z * 0.013) * 18);
          out[0] = GRASS_LUSH[0] + (GRASS_SUN[0] - GRASS_LUSH[0]) * (0.5 + nm(x, z));
          out[1] = GRASS_LUSH[1] + (GRASS_SUN[1] - GRASS_LUSH[1]) * (0.5 + nm(x, z));
          out[2] = GRASS_LUSH[2] + (GRASS_SUN[2] - GRASS_LUSH[2]) * (0.5 + nm(x, z));
          mix3(out, PEAK_ROCK, rockW * 0.9);
          mix3(out, SNOW, snowW * 0.92);
        } else {
          const slope = Math.sqrt(dhdx * dhdx + dhdz * dhdz);
          terrainColor(x, z, h, slope, rDist[idx], rHalf[idx], rBridge[idx] === 1, rDirt[idx] === 1, out);
        }
        col[p] = out[0]; col[p + 1] = out[1]; col[p + 2] = out[2];
      }
    }

    // --- Skirts -------------------------------------------------------------
    const edges = [
      { grid: (k) => k, s: 0, ox: step, oz: 0 },                 // north (iz=0)
      { grid: (k) => N * G + k, s: 1, ox: step, oz: 0 },         // south (iz=N)
      { grid: (k) => k * G, s: 2, ox: 0, oz: step },             // west (ix=0)
      { grid: (k) => k * G + N, s: 3, ox: 0, oz: step },         // east (ix=N)
    ];
    for (const edge of edges) {
      for (let k = 0; k < G; k++) {
        const gi = edge.grid(k);
        const vi = count + edge.s * G + k;
        const gp = gi * 3, vp = vi * 3;
        pos[vp] = pos[gp]; pos[vp + 1] = pos[gp + 1] - skirtDepth; pos[vp + 2] = pos[gp + 2];
        nor[vp] = nor[gp]; nor[vp + 1] = nor[gp + 1]; nor[vp + 2] = nor[gp + 2];
        col[vp] = col[gp]; col[vp + 1] = col[gp + 1]; col[vp + 2] = col[gp + 2];
        uv[vi * 2] = uv[gi * 2]; uv[vi * 2 + 1] = uv[gi * 2 + 1];
      }
    }

    // --- Indices ------------------------------------------------------------
    const gridTris = N * N * 2;
    const skirtTris = 4 * N * 2;
    const indices = new Uint16Array((gridTris + skirtTris) * 3);
    let ii = 0;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const a = j * G + i;
        const b = a + 1;
        const c = a + G;
        const d = c + 1;
        indices[ii++] = a; indices[ii++] = c; indices[ii++] = b;
        indices[ii++] = b; indices[ii++] = c; indices[ii++] = d;
      }
    }
    const skirtStart = [count, count + G, count + 2 * G, count + 3 * G];
    // North (outward -Z)
    for (let k = 0; k < N; k++) {
      const a = k, b = k + 1, a2 = skirtStart[0] + k, b2 = a2 + 1;
      indices[ii++] = a; indices[ii++] = b; indices[ii++] = a2;
      indices[ii++] = b; indices[ii++] = b2; indices[ii++] = a2;
    }
    // South (outward +Z)
    for (let k = 0; k < N; k++) {
      const a = N * G + k, b = a + 1, a2 = skirtStart[1] + k, b2 = a2 + 1;
      indices[ii++] = a; indices[ii++] = a2; indices[ii++] = b;
      indices[ii++] = b; indices[ii++] = a2; indices[ii++] = b2;
    }
    // West (outward -X)
    for (let k = 0; k < N; k++) {
      const a = k * G, b = (k + 1) * G, a2 = skirtStart[2] + k, b2 = a2 + 1;
      indices[ii++] = a; indices[ii++] = a2; indices[ii++] = b;
      indices[ii++] = b; indices[ii++] = a2; indices[ii++] = b2;
    }
    // East (outward +X)
    for (let k = 0; k < N; k++) {
      const a = k * G + N, b = (k + 1) * G + N, a2 = skirtStart[3] + k, b2 = a2 + 1;
      indices[ii++] = a; indices[ii++] = b; indices[ii++] = a2;
      indices[ii++] = b; indices[ii++] = b2; indices[ii++] = a2;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    return geometry;
  }

  _buildLeaf(leaf) {
    const t0 = performance.now();
    const geometry = this._sampleBuild(leaf);
    const entry = { geometry };
    this.cache.set(leaf.key, entry);
    this.builtCount++;
    this.buildMs += performance.now() - t0;
    return geometry;
  }

  _activateLeaf(leaf) {
    let entry = this.cache.get(leaf.key);
    if (entry) {
      // Refresh LRU order.
      this.cache.delete(leaf.key);
      this.cache.set(leaf.key, entry);
    } else {
      const geometry = this._buildLeaf(leaf);
      entry = { geometry };
      this.cache.set(leaf.key, entry);
    }
    const mesh = new THREE.Mesh(entry.geometry, this.material);
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = true;
    mesh.receiveShadow = this.settings.get('shadowQuality') > 0 && leaf.dist < 140;
    mesh.castShadow = false;
    mesh.name = `terrain-${leaf.key}`;
    this.root.add(mesh);
    this.active.set(leaf.key, mesh);
    this._evictCache();
  }

  _evictCache() {
    if (this.cache.size <= this.maxCache) return;
    for (const [key, entry] of this.cache) {
      if (this.active.has(key)) continue;
      entry.geometry.dispose();
      this.cache.delete(key);
      if (this.cache.size <= this.maxCache) break;
    }
  }

  // Build pending leaves within a time budget (ms). Returns remaining count.
  processQueue(budgetMs = this.frameBudgetMs) {
    if (this.queue.length === 0) return 0;
    const start = performance.now();
    while (this.queue.length > 0) {
      const leaf = this.queue.shift();
      if (!this.active.has(leaf.key)) this._activateLeaf(leaf);
      if (performance.now() - start > budgetMs) break;
    }
    return this.queue.length;
  }

  // Update streaming; call every frame with camera position.
  update(cam, dt) {
    if (!this.enabled) return;
    this.rebuildTimer -= dt;
    const moved2 = (cam.x - this.lastCam.x) ** 2 + (cam.z - this.lastCam.z) ** 2;
    if (moved2 > 100 || this.rebuildTimer <= 0) {
      this.rebuildTimer = 0.35;
      this.updateSelection(cam);
    }
    this.processQueue(this.frameBudgetMs);
    // Wetness darkens/smooths the terrain slightly during rain.
    const wet = this._wetness || 0;
    const targetRough = 0.95 - wet * 0.28;
    if (Math.abs(this.material.roughness - targetRough) > 0.004) this.material.roughness = targetRough;
  }

  async buildInitial(cam, onProgress = null) {
    this.lastCam.copy(cam);
    this.updateSelection(cam, true);
    const total = Math.max(1, this.queue.length + this.active.size);
    while (this.queue.length > 0) {
      // Build 2 chunks per slice, then yield so the loading UI can repaint.
      for (let i = 0; i < 2 && this.queue.length > 0; i++) {
        const leaf = this.queue.shift();
        if (!this.active.has(leaf.key)) this._activateLeaf(leaf);
      }
      if (onProgress) onProgress(1 - this.queue.length / total);
      await new Promise((r) => setTimeout(r, 0));
    }
    if (onProgress) onProgress(1);
  }

  getStats() {
    return {
      activeLeaves: this.active.size, cached: this.cache.size, queued: this.queue.length,
      built: this.builtCount, resolution: this.res, viewDistance: this.viewDistance,
    };
  }
}
