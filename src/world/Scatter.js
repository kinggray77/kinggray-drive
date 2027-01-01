// Deterministic chunked vegetation & rock scatter rendered through global
// InstancedMesh pools (near/far LODs), with cell caching, budgets by preset,
// distance culling, forest-density placement and trunk/rock colliders.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WORLD, FORD, clamp, smoothstep } from './Geo.js';
import { rawHeight, rawSlope, forestDensity, mountainMask } from './HeightField.js';
import { hash2, mulberry32 } from './Noise.js';
import { fieldAt, insideAnyField, VILLAGE } from './WorldLayout.js';

const CELL = 128;
const cellKey = (cx, cz) => `${cx},${cz}`;

function colorize(geo, hex) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function prep(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (!g.attributes.uv) {
    const n = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  }
  g.deleteAttribute('tangent');
  return g;
}

function mergeParts(parts) {
  const prepped = parts.map(prep);
  const merged = mergeGeometries(prepped, false);
  prepped.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function makePineGeometry() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.17, 0.26, 2.4, 5, 1, true);
  trunk.translate(0, 1.2, 0);
  parts.push(colorize(prep(trunk), 0x4d3828));
  const tiers = [
    { r: 2.15, h: 3.3, y: 1.75, c: 0x2a5229 },
    { r: 1.65, h: 3.0, y: 3.55, c: 0x32602f },
    { r: 1.1, h: 2.7, y: 5.25, c: 0x3c6c35 },
  ];
  for (const t of tiers) {
    const cone = new THREE.ConeGeometry(t.r, t.h, 7, 1, true);
    cone.translate(0, t.y + t.h * 0.5, 0);
    parts.push(colorize(prep(cone), t.c));
  }
  return mergeParts(parts);
}

function makePineFarGeometry() {
  const cone = new THREE.ConeGeometry(2.3, 7.8, 5, 1, true);
  cone.translate(0, 3.9, 0);
  return mergeParts([colorize(prep(cone), 0x2c5730)]);
}

function makeBroadleafGeometry() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.2, 0.32, 2.9, 6, 1, true);
  trunk.translate(0, 1.45, 0);
  parts.push(colorize(prep(trunk), 0x54402c));
  const blobs = [
    { r: 2.15, x: 0, y: 4.55, z: 0, c: 0x3f6a2e },
    { r: 1.55, x: 1.25, y: 3.75, z: 0.45, c: 0x4b7934 },
    { r: 1.6, x: -1.2, y: 3.85, z: -0.5, c: 0x365f2a },
    { r: 1.25, x: 0.2, y: 5.35, z: -0.4, c: 0x4f7f37 },
  ];
  for (const b of blobs) {
    const ico = new THREE.IcosahedronGeometry(b.r, 0);
    ico.scale(1, 0.88, 1);
    ico.translate(b.x, b.y, b.z);
    parts.push(colorize(prep(ico), b.c));
  }
  return mergeParts(parts);
}

function makeBroadleafFarGeometry() {
  const ico = new THREE.IcosahedronGeometry(2.45, 0);
  ico.scale(1.05, 1.12, 1.05);
  ico.translate(0, 4.35, 0);
  return mergeParts([colorize(prep(ico), 0x406b30)]);
}

function makeBushGeometry() {
  const parts = [];
  const a = new THREE.IcosahedronGeometry(0.95, 0);
  a.scale(1.15, 0.72, 1.0); a.translate(0, 0.55, 0);
  parts.push(colorize(prep(a), 0x456c30));
  const b = new THREE.IcosahedronGeometry(0.7, 0);
  b.scale(1.0, 0.75, 1.0); b.translate(0.75, 0.42, 0.3);
  parts.push(colorize(prep(b), 0x527a38));
  return mergeParts(parts);
}

function makeRockGeometry() {
  const ico = new THREE.IcosahedronGeometry(1, 1); // 80 tris, faceted
  const g = prep(ico);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const r = 1 + 0.24 * Math.sin(x * 3.1 + y * 2.3 + 1.2) + 0.17 * Math.sin(z * 4.7 - y * 1.9);
    pos.setXYZ(i, x * r * 0.95, y * r * 0.78, z * r * 0.9);
  }
  // Per-face grey tint for craggy shading.
  const col = new Float32Array(pos.count * 3);
  const base = new THREE.Color(0x8a8277);
  for (let f = 0; f < pos.count / 3; f++) {
    const h = hash2(f, 17, 91);
    const k = 0.72 + h * 0.5;
    for (let v = 0; v < 3; v++) {
      const i = f * 3 + v;
      col[i * 3] = base.r * k; col[i * 3 + 1] = base.g * k; col[i * 3 + 2] = base.b * k;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

function makeGrassGeometry() {
  // Three crossed, tapered blades (6 triangles) with root-to-tip colour gradient.
  const pos = [];
  const col = [];
  const nor = [];
  const uv = [];
  const root = new THREE.Color(0x3c6327);
  const tip = new THREE.Color(0x8aa64a);
  const addQuad = (angle, width, height, lean) => {
    const c = Math.cos(angle), s = Math.sin(angle);
    const hw = width * 0.5;
    // Tapered triangle blade = one quad folded? Use 2-triangle tapered strip (4 verts).
    const p = [
      [-hw, 0, 0], [hw, 0, 0], [hw * 0.35 + lean, height, 0], [-hw * 0.35 + lean, height, 0],
    ];
    const rot = ([x, y, z]) => [x * c - z * s, y, x * s + z * c];
    const idx = [0, 1, 2, 0, 2, 3];
    for (const k of idx) {
      const [rx, ry, rz] = rot(p[k]);
      pos.push(rx, ry, rz);
      const cc = k < 2 ? root : tip;
      col.push(cc.r, cc.g, cc.b);
      nor.push(0, 1, 0);
      uv.push(0, 0);
    }
  };
  addQuad(0, 0.62, 0.62, 0.12);
  addQuad(Math.PI / 3, 0.58, 0.55, -0.1);
  addQuad(-Math.PI / 3, 0.6, 0.58, 0.08);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  g.computeBoundingSphere();
  return g;
}

const BUDGETS = {
  verylow: { trees: 1050, nearTrees: 360, rocks: 120, bushes: 150, grass: 0, treeDist: 560, nearDist: 120, grassRadius: 0 },
  low: { trees: 1500, nearTrees: 500, rocks: 170, bushes: 230, grass: 180, treeDist: 700, nearDist: 140, grassRadius: 52 },
  medium: { trees: 2150, nearTrees: 700, rocks: 230, bushes: 320, grass: 360, treeDist: 920, nearDist: 165, grassRadius: 66 },
  high: { trees: 2800, nearTrees: 900, rocks: 290, bushes: 420, grass: 540, treeDist: 1250, nearDist: 195, grassRadius: 80 },
  ultra: { trees: 3500, nearTrees: 1100, rocks: 340, bushes: 520, grass: 720, treeDist: 1600, nearDist: 235, grassRadius: 95 },
};

const MAX_CAPS = { trees: 3600, rocks: 360, bushes: 540, grass: 740 };

class Pool {
  constructor(parent, geometry, material, capacity, opts = {}) {
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = !!opts.castShadow;
    this.mesh.receiveShadow = !!opts.receiveShadow;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.name = opts.name || 'scatter-pool';
    this.capacity = capacity;
    this.count = 0;
    this._dummy = new THREE.Object3D();
    parent.add(this.mesh);
  }

  reset() { this.count = 0; }

  push(x, y, z, rotY, sx, sy, sz, tilt = 0) {
    if (this.count >= this.capacity) return false;
    const d = this._dummy;
    d.position.set(x, y, z);
    d.rotation.set(tilt, rotY, 0);
    d.scale.set(sx, sy, sz);
    d.updateMatrix();
    this.mesh.setMatrixAt(this.count, d.matrix);
    this.count++;
    return true;
  }

  finish() {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export class Scatter {
  constructor(scene, sampler, settings) {
    this.scene = scene;
    this.sampler = sampler;
    this.roads = sampler.roads;
    this.settings = settings;
    this.group = new THREE.Group();
    this.group.name = 'scatter';
    scene.add(this.group);
    this.cells = new Map();
    this.pending = new Set();
    this.lastCellX = 1e9;
    this.lastCellZ = 1e9;
    this.refreshTimer = 0;
    this.nearbyColliders = [];
    this.budget = BUDGETS.verylow;
    this.enabled = true;
    this.pendingCellsLeft = 0;
    this._pendingMode = false;
    this.stats = { trees: 0, rocks: 0, bushes: 0, grass: 0, cells: 0 };

    this.treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.0 });
    this.rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0.0, flatShading: true });
    this.grassMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });

    const gPine = makePineGeometry();
    const gPineFar = makePineFarGeometry();
    const gBroad = makeBroadleafGeometry();
    const gBroadFar = makeBroadleafFarGeometry();
    const gBush = makeBushGeometry();
    const gRock = makeRockGeometry();
    const gGrass = makeGrassGeometry();

    const p = this.group;
    this.pools = {
      pineNear: new Pool(p, gPine, this.treeMat, MAX_CAPS.trees, { name: 'pines-near' }),
      pineFar: new Pool(p, gPineFar, this.treeMat, MAX_CAPS.trees, { name: 'pines-far' }),
      broadNear: new Pool(p, gBroad, this.treeMat, MAX_CAPS.trees, { name: 'broadleaf-near' }),
      broadFar: new Pool(p, gBroadFar, this.treeMat, MAX_CAPS.trees, { name: 'broadleaf-far' }),
      bush: new Pool(p, gBush, this.treeMat, MAX_CAPS.bushes, { name: 'bushes' }),
      rock: new Pool(p, gRock, this.rockMat, MAX_CAPS.rocks, { name: 'rocks' }),
      grass: new Pool(p, gGrass, this.grassMat, MAX_CAPS.grass, { name: 'grass' }),
    };
    this.applyShadows();
    this.applyQuality();
  }

  applyShadows() {
    const sq = this.settings.get('shadowQuality');
    const on = sq > 0;
    for (const key of ['pineNear', 'broadNear', 'bush', 'rock']) {
      this.pools[key].mesh.castShadow = on;
      this.pools[key].mesh.receiveShadow = on;
    }
    for (const key of ['pineFar', 'broadFar']) {
      this.pools[key].mesh.castShadow = false;
      this.pools[key].mesh.receiveShadow = false;
    }
  }

  applyQuality() {
    const preset = this.settings.get('qualityPreset') || 'low';
    const base = BUDGETS[preset] || BUDGETS.low;
    const veg = this.settings.get('vegetationDensity');
    const gd = this.settings.get('grassDensity');
    const view = this.settings.get('viewDistance') || 1000;
    const budget = {
      ...base,
      trees: Math.round(base.trees * clamp(veg, 0.1, 1.4)),
      nearTrees: Math.round(base.nearTrees * clamp(veg, 0.1, 1.4)),
      rocks: Math.round(base.rocks * clamp(veg + 0.2, 0.2, 1.3)),
      bushes: Math.round(base.bushes * clamp(veg, 0.1, 1.4)),
      grass: Math.round(base.grass * clamp(gd, 0, 1.2)),
      treeDist: Math.min(base.treeDist, view * 0.72),
      grassRadius: (base.grassRadius || 0) * (gd > 0 ? 1 : 0),
    };
    this.budget = budget;
    this.lastCellX = 1e9;
    this.refreshTimer = 0;
  }

  _generateCell(cx, cz) {
    const key = cellKey(cx, cz);
    const seed = (Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) >>> 0;
    const rnd = mulberry32(seed);
    const ox = cx * CELL, oz = cz * CELL;
    const trees = [], rocks = [], bushes = [], grass = [];
    const nearWater = (x, z) => {
      const rp = Math.abs(x - (430 + 120 * Math.sin(z * 0.0018 - 0.3) + 45 * Math.sin(z * 0.0047) + 14 * Math.sin(z * 0.011 + 0.7)));
      return rp < 30;
    };
    const blocked = (x, z, margin) => {
      if (insideAnyField(x, z, margin)) return true;
      const vdx = x - VILLAGE.center[0], vdz = z - VILLAGE.center[1];
      if (vdx * vdx + vdz * vdz < 200 * 200) return true;
      const edx = x - 1345, edz = z + 1408;
      if (edx * edx + edz * edz < 34 * 34) return true;
      const mdx = x - FORD.x, mdz = z - FORD.z;
      if (mdx * mdx + mdz * mdz < 30 * 30) return true;
      return false;
    };
    const roadClearance = (x, z, margin) => {
      const hit = this.roads.nearestRoad(x, z);
      if (!hit) return margin;
      const extra = hit.seg.kind === 'dirt' ? 4.4 : hit.seg.kind === 'lane' ? 5.5 : 6.8;
      const d = hit.dist - hit.seg.halfWidth - extra - margin;
      return d;
    };

    // --- Trees: 36 candidates per cell, acceptance by forest density --------
    const TREE_CAND = 36;
    for (let i = 0; i < TREE_CAND; i++) {
      const x = ox + rnd() * CELL, z = oz + rnd() * CELL;
      const roll = rnd(), speciesRoll = rnd(), sRoll = rnd(), rRoll = rnd();
      if (blocked(x, z, 3)) continue;
      if (nearWater(x, z)) continue;
      const h = rawHeight(x, z);
      if (h < WORLD.waterLevel + 1.5) continue;
      const slope = rawSlope(x, z, 2.2);
      if (slope > 0.95) continue;
      const fd = forestDensity(x, z, h, slope);
      if (roll > fd * 1.18 + 0.035) continue;
      if (roadClearance(x, z, 0) < 0) continue;
      const y = this.sampler.heightAt(x, z);
      const pineBias = 0.52 + (h - 90) * 0.0012 + (mountainMask(x, z) > 0.4 ? 0.12 : 0);
      const pine = speciesRoll < clamp(pineBias, 0.3, 0.86);
      const scale = 0.72 + sRoll * 0.72;
      trees.push({
        pine, x, y, z,
        scale,
        sy: scale * (0.88 + rRoll * 0.34),
        rot: rRoll * Math.PI * 2,
        tilt: (rRoll - 0.5) * 0.06,
        radius: (pine ? 0.36 : 0.44) * scale + 0.22,
      });
    }

    // --- Rocks ---------------------------------------------------------------
    const ROCK_CAND = 12;
    for (let i = 0; i < ROCK_CAND; i++) {
      const x = ox + rnd() * CELL, z = oz + rnd() * CELL;
      const roll = rnd(), sRoll = rnd(), rRoll = rnd();
      const h = rawHeight(x, z);
      const slope = rawSlope(x, z, 2);
      const rp = Math.abs(x - (430 + 120 * Math.sin(z * 0.0018 - 0.3) + 45 * Math.sin(z * 0.0047)));
      const mountain = mountainMask(x, z);
      const chance = 0.12 + slope * 0.7 + mountain * 0.3 + (rp < 34 ? 0.45 : 0);
      if (roll > chance) continue;
      if (h < WORLD.waterLevel + 0.2) continue;
      if (blocked(x, z, 1) || roadClearance(x, z, 0) < -1.4) continue;
      const scale = 0.35 + sRoll * sRoll * 1.9;
      const y = this.sampler.heightAt(x, z) - scale * 0.32;
      rocks.push({
        x, y, z, scale,
        sy: scale * (0.65 + rRoll * 0.55),
        rot: rRoll * Math.PI * 2,
        radius: scale * 0.82,
        top: scale * 0.85,
      });
    }

    // --- Bushes --------------------------------------------------------------
    const BUSH_CAND = 18;
    for (let i = 0; i < BUSH_CAND; i++) {
      const x = ox + rnd() * CELL, z = oz + rnd() * CELL;
      const roll = rnd(), sRoll = rnd(), rRoll = rnd();
      if (blocked(x, z, 0) || roadClearance(x, z, 0.5) < 0 || nearWater(x, z)) continue;
      const h = rawHeight(x, z);
      if (h < WORLD.waterLevel + 1.2) continue;
      const slope = rawSlope(x, z, 2);
      const fd = forestDensity(x, z, h, slope);
      if (roll > 0.14 + fd * 0.62) continue;
      const scale = 0.65 + sRoll * 0.85;
      bushes.push({
        x, y: this.sampler.heightAt(x, z), z,
        scale, rot: rRoll * Math.PI * 2, tilt: (rRoll - 0.5) * 0.15,
      });
    }

    // --- Grass tufts (dense, only rendered near the player) -------------------
    const GRASS_CAND = 190;
    for (let i = 0; i < GRASS_CAND; i++) {
      const x = ox + rnd() * CELL, z = oz + rnd() * CELL;
      const roll = rnd(), sRoll = rnd(), rRoll = rnd();
      if (blocked(x, z, 0.5)) continue;
      const hit = this.roads.nearestRoad(x, z);
      if (hit && hit.dist < hit.seg.halfWidth + 1.9) continue;
      if (hit && hit.seg.bridge) continue;
      const h = rawHeight(x, z);
      if (h < WORLD.waterLevel + 1.0) continue;
      const slope = rawSlope(x, z, 1.8);
      if (slope > 0.62) continue;
      const patch = 0.55 + 0.45 * Math.sin(x * 0.045 + Math.sin(z * 0.03) * 2.0);
      if (roll > 0.3 + patch * 0.55) continue;
      grass.push({
        x, y: this.sampler.heightAt(x, z) + 0.02, z,
        scale: 0.75 + sRoll * 0.9, sy: 0.75 + rRoll * 0.75, rot: rRoll * Math.PI * 2,
      });
    }

    const cell = { key, cx, cz, x: ox + CELL * 0.5, z: oz + CELL * 0.5, trees, rocks, bushes, grass };
    this.cells.set(key, cell);
    this.pending.delete(key);
    return cell;
  }

  _cellAvailable(cx, cz, maxNew) {
    const key = cellKey(cx, cz);
    if (this.cells.has(key)) return true;
    if (maxNew.left <= 0) return false;
    maxNew.left--;
    this._generateCell(cx, cz);
    return true;
  }

  // Fill the instance pools from cached cells around the player. Missing cells
  // are generated nearest-first up to maxNew.left, avoiding frame spikes.
  _fill(px, pz, maxNew) {
    const b = this.budget;
    const eyeY = rawHeight(px, pz) + 2.0;
    const range = Math.ceil(b.treeDist / CELL) + 1;
    const pcx = Math.floor(px / CELL), pcz = Math.floor(pz / CELL);
    const cand = [];
    for (let cz = pcz - range; cz <= pcz + range; cz++) {
      for (let cx = pcx - range; cx <= pcx + range; cx++) {
        const wx = cx * CELL + CELL * 0.5, wz = cz * CELL + CELL * 0.5;
        const dist = Math.hypot(wx - px, wz - pz);
        if (dist > b.treeDist + CELL * 0.75 && dist > b.grassRadius + CELL * 0.75) continue;
        cand.push({ cx, cz, dist });
      }
    }
    cand.sort((a, c) => a.dist - c.dist);
    const list = [];
    let missing = 0;
    for (const c of cand) {
      if (!this._cellAvailable(c.cx, c.cz, maxNew)) { missing++; continue; }
      list.push({ cell: this.cells.get(cellKey(c.cx, c.cz)), dist: c.dist });
    }

    for (const k of Object.keys(this.pools)) this.pools[k].reset();
    const treeBudget = b.trees, nearBudget = Math.min(b.nearTrees, treeBudget);
    let treesPlaced = 0, nearPlaced = 0;
    const colliders = [];
    const colR2 = 85 * 85;

    for (const { cell } of list) {
      // --- trees ---
      for (const t of cell.trees) {
        if (treesPlaced >= treeBudget) break;
        const dx = t.x - px, dz = t.z - pz;
        const dist = Math.sqrt(dx * dx + dz * dz);
        if (dist > b.treeDist) continue;
        const near = dist <= b.nearDist && nearPlaced < nearBudget;
        let ok;
        if (near) {
          ok = t.pine
            ? this.pools.pineNear.push(t.x, t.y, t.z, t.rot, t.scale, t.sy, t.scale, t.tilt)
            : this.pools.broadNear.push(t.x, t.y, t.z, t.rot, t.scale, t.sy, t.scale, t.tilt);
          if (ok) nearPlaced++;
        } else {
          ok = t.pine
            ? this.pools.pineFar.push(t.x, t.y, t.z, t.rot, t.scale * 1.06, t.sy * 1.06, t.scale * 1.06)
            : this.pools.broadFar.push(t.x, t.y, t.z, t.rot, t.scale * 1.08, t.sy * 1.08, t.scale * 1.08);
        }
        if (ok) {
          treesPlaced++;
          const d2 = dx * dx + dz * dz;
          if (d2 < colR2 && t.y < 800) {
            colliders.push({ type: 'circle', x: t.x, y: t.y, z: t.z, r: t.radius, top: t.y + 7 * t.sy * 0.55, kind: 'tree' });
          }
        }
      }
      // --- rocks ---
      if (this.pools.rock.count < b.rocks) {
        for (const r of cell.rocks) {
          if (this.pools.rock.count >= b.rocks) break;
          const dx = r.x - px, dz = r.z - pz;
          if (dx * dx + dz * dz > b.treeDist * b.treeDist) continue;
          if (this.pools.rock.push(r.x, r.y, r.z, r.rot, r.scale, r.sy, r.scale)) {
            if (dx * dx + dz * dz < colR2 && r.scale > 0.5) {
              colliders.push({ type: 'circle', x: r.x, y: r.y, z: r.z, r: r.radius, top: r.y + r.sy * 0.8, kind: 'rock' });
            }
          }
        }
      }
      // --- bushes ---
      if (this.pools.bush.count < b.bushes) {
        for (const s of cell.bushes) {
          if (this.pools.bush.count >= b.bushes) break;
          const dx = s.x - px, dz = s.z - pz;
          if (dx * dx + dz * dz > Math.min(b.treeDist, 360) ** 2 && dx * dx + dz * dz > (b.nearDist + 80) ** 2) continue;
          this.pools.bush.push(s.x, s.y, s.z, s.rot, s.scale, s.scale, s.scale, s.tilt);
        }
      }
      // --- grass (near only) ---
      if (b.grass > 0 && this.pools.grass.count < b.grass) {
        const gr = b.grassRadius * 1.12;
        const gr2 = gr * gr;
        for (const g of cell.grass) {
          if (this.pools.grass.count >= b.grass) break;
          const dx = g.x - px, dz = g.z - pz;
          if (dx * dx + dz * dz > gr2) continue;
          this.pools.grass.push(g.x, g.y, g.z, g.rot, g.scale, g.scale * g.sy, g.scale);
        }
      }
    }
    for (const k of Object.keys(this.pools)) this.pools[k].finish();
    this.nearbyColliders = colliders;
    this.stats = {
      trees: treesPlaced, rocks: this.pools.rock.count, bushes: this.pools.bush.count,
      grass: this.pools.grass.count, cells: list.length, missing, eyeY,
    };
    // Trim stale cache far from the player.
    if (this.cells.size > 520) {
      for (const [key, cell] of this.cells) {
        const dx = cell.x - px, dz = cell.z - pz;
        if (dx * dx + dz * dz > 1900 * 1900) this.cells.delete(key);
      }
    }
    return missing;
  }

  update(playerPos, dt) {
    if (!this.enabled) return;
    const px = playerPos.x, pz = playerPos.z;
    const cx = Math.floor(px / CELL), cz = Math.floor(pz / CELL);
    this.refreshTimer -= dt;
    const moved = cx !== this.lastCellX || cz !== this.lastCellZ;
    if (moved) {
      this.lastCellX = cx; this.lastCellZ = cz;
      this.refreshTimer = 0.25;
      const missing = this._fill(px, pz, { left: 2 });
      this.pendingCellsLeft = missing;
      this._pendingMode = missing > 0;
    } else if (this._pendingMode && this.refreshTimer <= 0) {
      this.refreshTimer = 0.22;
      const missing = this._fill(px, pz, { left: 2 });
      this.pendingCellsLeft = missing;
      if (missing === 0) this._pendingMode = false;
    }
  }

  // Synchronously prepare cells around spawn during the loading stage.
  async buildInitial(playerPos, onProgress = null) {
    const px = playerPos.x, pz = playerPos.z;
    const b = this.budget;
    const range = Math.ceil(b.treeDist / CELL) + 1;
    const pcx = Math.floor(px / CELL), pcz = Math.floor(pz / CELL);
    const keys = [];
    for (let cz = pcz - range; cz <= pcz + range; cz++) {
      for (let cx = pcx - range; cx <= pcx + range; cx++) {
        const dist = Math.hypot(cx * CELL + CELL * 0.5 - px, cz * CELL + CELL * 0.5 - pz);
        if (dist <= b.treeDist + CELL * 0.75) keys.push([cx, cz, dist]);
      }
    }
    keys.sort((a, c) => a[2] - c[2]);
    let i = 0;
    for (const [cx, cz] of keys) {
      const key = cellKey(cx, cz);
      if (!this.cells.has(key)) this._generateCell(cx, cz);
      i++;
      if (onProgress && i % 6 === 0) {
        onProgress(i / keys.length);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    this._fill(px, pz, { left: 0 });
    this.lastCellX = Math.floor(px / CELL);
    this.lastCellZ = Math.floor(pz / CELL);
    this.pendingCellsLeft = 0;
    this._pendingMode = false;
  }
}
