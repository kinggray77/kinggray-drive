// Road ribbons, viaducts, guardrails and their physical colliders.
// Roads are built as frustum-cullable chunks with shared PBR materials.

import * as THREE from 'three';
import { WORLD, clamp } from './Geo.js';
import { makeAsphaltTexture, makeGravelTexture } from '../render/Textures.js';
import { VILLAGE } from './WorldLayout.js';

const CHUNK_LENGTH = 480;

function roadNormal(samples, i, closed, out) {
  const n = samples.length;
  const a = samples[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
  const b = samples[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
  const s = samples[i];
  const ds = Math.max(0.01, Math.hypot(b.x - a.x, b.z - a.z));
  const grade = (b.y - a.y) / ds;
  const tx = s.tx, tz = s.tz;
  out.set(-grade * tx, 1, -grade * tz).normalize();
  return out;
}

function buildRibbonGeometry(samples, halfWidth, yOffset, vScale, closed, startIdx, endIdx) {
  // samples: subset inclusive range of road samples (with wrap handled by caller).
  const n = samples.length;
  const count = endIdx - startIdx + 1;
  const pos = new Float32Array(count * 2 * 3);
  const nor = new Float32Array(count * 2 * 3);
  const uv = new Float32Array(count * 2 * 2);
  const tmpN = new THREE.Vector3();
  for (let k = 0; k < count; k++) {
    const i = closed ? (startIdx + k) % n : startIdx + k;
    const s = samples[i];
    const y = s.y + yOffset;
    // Left vertex (u=0), right vertex (u=1).
    const lx = s.x - s.rx * halfWidth, lz = s.z - s.rz * halfWidth;
    const rx = s.x + s.rx * halfWidth, rz = s.z + s.rz * halfWidth;
    let v = s.s * vScale;
    // Keep v continuous when wrapping around a closed loop.
    if (closed && startIdx + k >= n) v = (s.s + roadLengthHint) * vScale;
    roadNormal(samples, i, closed, tmpN);
    const o = k * 6;
    pos[o] = lx; pos[o + 1] = y; pos[o + 2] = lz;
    pos[o + 3] = rx; pos[o + 4] = y; pos[o + 5] = rz;
    nor[o] = tmpN.x; nor[o + 1] = tmpN.y; nor[o + 2] = tmpN.z;
    nor[o + 3] = tmpN.x; nor[o + 4] = tmpN.y; nor[o + 5] = tmpN.z;
    uv[k * 4] = 0; uv[k * 4 + 1] = v;
    uv[k * 4 + 2] = 1; uv[k * 4 + 3] = v;
  }
  const idx = new Uint32Array((count - 1) * 6);
  let ii = 0;
  for (let k = 0; k < count - 1; k++) {
    const L0 = k * 2, R0 = k * 2 + 1, L1 = (k + 1) * 2, R1 = L1 + 1;
    idx[ii++] = L0; idx[ii++] = R0; idx[ii++] = R1;
    idx[ii++] = L0; idx[ii++] = R1; idx[ii++] = L1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingSphere();
  return geo;
}
let roadLengthHint = 0;

// Extruded box-section ribbon following a road edge (rails, parapets, fascia).
function buildBoxRibbon(samples, indices, lateral, yCenter, thickness, height, closed) {
  // indices: array of sample indices (contiguous along the road). Returns Geometry.
  const count = indices.length;
  if (count < 2) return null;
  // Four strips around the box section: top, bottom, outer lateral, inner lateral.
  const strips = [
    { key: 'top', lat: [thickness * 0.5, -thickness * 0.5], vert: [height * 0.5, height * 0.5] },
    { key: 'bottom', lat: [thickness * 0.5, -thickness * 0.5], vert: [-height * 0.5, -height * 0.5] },
    { key: 'outer', lat: [thickness * 0.5, thickness * 0.5], vert: [height * 0.5, -height * 0.5] },
    { key: 'inner', lat: [-thickness * 0.5, -thickness * 0.5], vert: [height * 0.5, -height * 0.5] },
  ];
  const vertsPerStrip = count * 2;
  const totalVerts = strips.length * vertsPerStrip;
  const pos = new Float32Array(totalVerts * 3);
  const idx = [];
  let vo = 0;
  for (let sf = 0; sf < strips.length; sf++) {
    const strip = strips[sf];
    const base = vo;
    for (let k = 0; k < count; k++) {
      const s = samples[indices[k]];
      for (let e = 0; e < 2; e++) {
        const lat = lateral + strip.lat[e];
        const y = s.y + yCenter + strip.vert[e];
        pos[vo * 3] = s.x + s.rx * lat;
        pos[vo * 3 + 1] = y;
        pos[vo * 3 + 2] = s.z + s.rz * lat;
        vo++;
      }
    }
    for (let k = 0; k < count - 1; k++) {
      const a = base + k * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export class RoadMeshes {
  constructor(scene, roads, settings, renderer, sampler) {
    this.scene = scene;
    this.roads = roads;
    this.settings = settings;
    this.renderer = renderer;
    this.sampler = sampler;
    this.group = new THREE.Group();
    this.group.name = 'roads';
    scene.add(this.group);
    this.colliders = [];
    this.wetness = 0;
    this.textures = [];
    this.materials = {};

    const aniso = Math.min(renderer ? renderer.maxAnisotropy : 1, 4);
    const texHighway = makeAsphaltTexture('highway', aniso);
    const texPass = makeAsphaltTexture('pass', aniso);
    const texLane = makeAsphaltTexture('lane', aniso);
    const texGravel = makeGravelTexture(aniso);
    this.textures.push(texHighway, texPass, texLane, texGravel);
    this.materials.highway = new THREE.MeshStandardMaterial({ map: texHighway, roughness: 0.86, metalness: 0.0, color: 0xffffff });
    this.materials.pass = new THREE.MeshStandardMaterial({ map: texPass, roughness: 0.86, metalness: 0.0, color: 0xffffff });
    this.materials.lane = new THREE.MeshStandardMaterial({ map: texLane, roughness: 0.88, metalness: 0.0, color: 0xffffff });
    this.materials.gravel = new THREE.MeshStandardMaterial({ map: texGravel, roughness: 0.97, metalness: 0.0, color: 0xffffff });
    this.asphaltMaterials = [this.materials.highway, this.materials.pass, this.materials.lane];
    this.materials.concrete = new THREE.MeshStandardMaterial({ color: 0x9a958c, roughness: 0.9, metalness: 0.0 });
    this.materials.steel = new THREE.MeshStandardMaterial({ color: 0xc4c9cc, roughness: 0.42, metalness: 0.65, side: THREE.DoubleSide });
    this.materials.post = new THREE.MeshStandardMaterial({ color: 0x9ea4a8, roughness: 0.55, metalness: 0.4 });
    this.materials.railDark = new THREE.MeshStandardMaterial({ color: 0x6f767b, roughness: 0.5, metalness: 0.55, side: THREE.DoubleSide });

    this._junctionPoints = [];
    for (const road of roads.roads) {
      if (!road.closed) {
        const a = road.samples[0];
        const b = road.samples[road.sampleCount - 1];
        this._junctionPoints.push({ x: a.x, z: a.z }, { x: b.x, z: b.z });
      }
    }

    this._buildAll();
  }

  _buildAll() {
    for (const road of this.roads.roads) this._buildRoadSurface(road);
    this._buildBridgeStructures();
    this._buildGuardrails();
  }

  _vScaleFor(road) {
    return 1 / (road.kind === 'dirt' ? 8 : 12);
  }

  _buildRoadSurface(road) {
    const samples = road.samples;
    const n = road.sampleCount;
    const closed = road.closed;
    const totalLen = road.length;
    const vScale = this._vScaleFor(road);
    roadLengthHint = totalLen;
    const matKey = road.kind === 'dirt' ? 'gravel' : road.kind === 'pass' ? 'pass' : road.kind === 'highway' ? 'highway' : 'lane';
    const material = this.materials[matKey];
    const chunks = Math.max(1, Math.round(totalLen / CHUNK_LENGTH));
    // Chunk boundaries in sample index space.
    for (let c = 0; c < chunks; c++) {
      let startIdx, endIdx;
      if (closed) {
        startIdx = Math.floor((c / chunks) * n);
        endIdx = c === chunks - 1 ? n : Math.floor(((c + 1) / chunks) * n);
        // Slice data with wrap-around appended so geometry builder is contiguous.
        const slice = [];
        const len = endIdx - startIdx + 1;
        for (let k = 0; k < len; k++) slice.push(samples[(startIdx + k) % n]);
        // Build directly via generic function on slice (closed=false since wrapped).
        const geo = this._buildSliceGeometry(slice, road, vScale, startIdx >= n ? 0 : 0);
        const mesh = new THREE.Mesh(geo, material);
        mesh.receiveShadow = this.settings.get('shadowQuality') > 0;
        mesh.castShadow = false;
        mesh.matrixAutoUpdate = false;
        mesh.name = `${road.id}-road-${c}`;
        this.group.add(mesh);
      } else {
        startIdx = Math.floor((c / chunks) * (n - 1));
        endIdx = c === chunks - 1 ? n - 1 : Math.floor(((c + 1) / chunks) * (n - 1));
        if (endIdx <= startIdx) continue;
        const geo = buildRibbonGeometry(samples, road.halfWidth, 0.075, vScale, false, startIdx, endIdx);
        const mesh = new THREE.Mesh(geo, material);
        mesh.receiveShadow = this.settings.get('shadowQuality') > 0;
        mesh.castShadow = false;
        mesh.matrixAutoUpdate = false;
        mesh.name = `${road.id}-road-${c}`;
        this.group.add(mesh);
      }
    }
  }

  _buildSliceGeometry(slice, road, vScale, _unused) {
    // slice is contiguous and may have been closed by repeating sample 0.
    const count = slice.length;
    const halfWidth = road.halfWidth;
    const pos = new Float32Array(count * 6);
    const nor = new Float32Array(count * 6);
    const uv = new Float32Array(count * 4);
    const tmpN = new THREE.Vector3();
    let wrapOffset = 0;
    // For normals, use slice neighbors (works at the wrap seam).
    for (let k = 0; k < count; k++) {
      const s = slice[k];
      if (k > 0 && s.s < slice[k - 1].s - 1) wrapOffset += road.length;
      const a = slice[Math.max(0, k - 1)];
      const b = slice[Math.min(count - 1, k + 1)];
      const ds = Math.max(0.01, Math.hypot(b.x - a.x, b.z - a.z));
      const grade = (b.y - a.y) / ds;
      tmpN.set(-grade * s.tx, 1, -grade * s.tz).normalize();
      const y = s.y + 0.075;
      const o = k * 6;
      pos[o] = s.x - s.rx * halfWidth; pos[o + 1] = y; pos[o + 2] = s.z - s.rz * halfWidth;
      pos[o + 3] = s.x + s.rx * halfWidth; pos[o + 4] = y; pos[o + 5] = s.z + s.rz * halfWidth;
      nor[o] = tmpN.x; nor[o + 1] = tmpN.y; nor[o + 2] = tmpN.z;
      nor[o + 3] = tmpN.x; nor[o + 4] = tmpN.y; nor[o + 5] = tmpN.z;
      // Continuous v across wrapped seams.
      const v = (s.s + wrapOffset) * vScale;
      uv[k * 4] = 0; uv[k * 4 + 1] = v;
      uv[k * 4 + 2] = 1; uv[k * 4 + 3] = v;
    }
    const idx = new Uint32Array((count - 1) * 6);
    let ii = 0;
    for (let k = 0; k < count - 1; k++) {
      const L0 = k * 2, R0 = k * 2 + 1, L1 = (k + 1) * 2, R1 = L1 + 1;
      idx[ii++] = L0; idx[ii++] = R0; idx[ii++] = R1;
      idx[ii++] = L0; idx[ii++] = R1; idx[ii++] = L1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    return geo;
  }

  _addMesh(geo, material, name, cast = false, receive = true) {
    if (!geo) return null;
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive && this.settings.get('shadowQuality') > 0;
    mesh.matrixAutoUpdate = false;
    mesh.name = name;
    this.group.add(mesh);
    return mesh;
  }

  _buildBridgeStructures() {
    const kings = this.roads.roadById.get('kingsway');
    const a = kings.bridgeStart, b = kings.bridgeEnd;
    if (a < 0) return;
    const idx = [];
    for (let i = Math.max(0, a - 1); i <= Math.min(kings.sampleCount - 1, b + 1); i++) idx.push(i);
    // Expand deck slightly beyond flagged samples for visual continuity.
    const samples = kings.samples;
    const hw = kings.halfWidth;
    // Fascia beams.
    for (const side of [-1, 1]) {
      const fascia = buildBoxRibbon(samples, idx, side * (hw + 0.16), -0.42, 0.42, 1.15, false);
      this._addMesh(fascia, this.materials.concrete, `bridge-fascia-${side}`);
      // Parapet.
      const parapet = buildBoxRibbon(samples, idx, side * (hw + 0.22), 0.42, 0.36, 0.92, false);
      this._addMesh(parapet, this.materials.concrete, `bridge-parapet-${side}`, true);
      // Steel handrail above parapet.
      const topRail = buildBoxRibbon(samples, idx, side * (hw + 0.22), 1.02, 0.1, 0.12, false);
      this._addMesh(topRail, this.materials.steel, `bridge-rail-${side}`);
      // Colliders along the inside face of the parapet.
      for (let k = 0; k < idx.length - 1; k += 2) {
        const s0 = samples[idx[k]];
        const s1 = samples[idx[Math.min(idx.length - 1, k + 2)]];
        const lat = side * (hw - 0.02);
        this.colliders.push({
          type: 'seg', ax: s0.x + s0.rx * lat, az: s0.z + s0.rz * lat, ay: s0.y,
          bx: s1.x + s1.rx * lat, bz: s1.z + s1.rz * lat, by: s1.y,
          radius: 0.4, top: 1.1, bounce: 0.32,
        });
      }
    }
    // Piers under the deck.
    const pierIndices = [a + 2, Math.floor((a + b) / 2), b - 2];
    const pierGeos = [];
    for (const pi of pierIndices) {
      const s = samples[pi];
      const ground = this.sampler ? this.sampler.raw(s.x, s.z) : WORLD.waterLevel - 2;
      const bottom = Math.min(ground, WORLD.waterLevel) - 1.5;
      const top = s.y - 0.9;
      const h = top - bottom;
      if (h <= 0.5) continue;
      for (const side of [-1, 1]) {
        const lat = side * hw * 0.58;
        const g = new THREE.BoxGeometry(1.3, h, 1.6);
        const m = new THREE.Matrix4();
        m.makeRotationY(Math.atan2(s.rx, s.rz));
        m.setPosition(s.x + s.rx * lat, bottom + h / 2, s.z + s.rz * lat);
        g.applyMatrix4(m);
        pierGeos.push(g);
      }
      // Cross-head beam.
      const g = new THREE.BoxGeometry(hw * 2.0, 0.8, 1.9);
      const m = new THREE.Matrix4();
      m.makeRotationY(Math.atan2(-s.tz, s.tx) + Math.PI / 2);
      m.setPosition(s.x, s.y - 1.1, s.z);
      g.applyMatrix4(m);
      pierGeos.push(g);
    }
    if (pierGeos.length) {
      // Merge piers manually (non-indexed concatenation).
      let total = 0;
      for (const g of pierGeos) total += g.index ? g.index.count : g.attributes.position.count;
      const pos = new Float32Array(total * 3);
      const nor = new Float32Array(total * 3);
      const uv = new Float32Array(total * 2);
      let po = 0, uo = 0;
      for (const g of pierGeos) {
        const p = g.attributes.position.array, n = g.attributes.normal.array, u = g.attributes.uv.array;
        if (g.index) {
          const ix = g.index.array;
          for (let i = 0; i < ix.length; i++) {
            const vi = ix[i];
            pos[po] = p[vi * 3]; pos[po + 1] = p[vi * 3 + 1]; pos[po + 2] = p[vi * 3 + 2];
            nor[po] = n[vi * 3]; nor[po + 1] = n[vi * 3 + 1]; nor[po + 2] = n[vi * 3 + 2];
            po += 3;
            uv[uo++] = u[vi * 2]; uv[uo++] = u[vi * 2 + 1];
          }
        } else {
          pos.set(p, po); nor.set(n, po); uv.set(u, uo);
          po += p.length; uo += u.length;
        }
        g.dispose();
      }
      const merged = new THREE.BufferGeometry();
      merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      merged.computeBoundingSphere();
      this._addMesh(merged, this.materials.concrete, 'bridge-piers', true);
    }
  }

  _nearJunction(x, z, radius) {
    for (const p of this._junctionPoints) {
      if ((p.x - x) ** 2 + (p.z - z) ** 2 < radius * radius) return true;
    }
    return false;
  }

  _buildGuardrails() {
    const postMatrices = [];
    const dummy = new THREE.Object3D();
    const addRail = (road, side, skipFn, radius = 0.3) => {
      const samples = road.samples;
      const n = road.sampleCount;
      const lat = side * (road.halfWidth + 0.62);
      // Collect runs of consecutive valid samples.
      const runs = [];
      let cur = [];
      for (let i = 0; i < (road.closed ? n + 1 : n); i++) {
        const s = samples[i % n];
        const ok = !skipFn(s, i);
        if (ok) {
          cur.push(i % n);
          if (cur.length >= 2) {
            // Post every other sample along the rail.
            if (cur.length % 2 === 1) {
              dummy.position.set(s.x + s.rx * lat, s.y + 0.34, s.z + s.rz * lat);
              dummy.rotation.set(0, Math.atan2(s.tx, s.tz), 0);
              dummy.scale.set(1, 1, 1);
              dummy.updateMatrix();
              postMatrices.push(dummy.matrix.clone());
            }
          }
        } else {
          if (cur.length >= 2) runs.push(cur);
          cur = [];
        }
      }
      if (cur.length >= 2) runs.push(cur);
      for (const run of runs) {
        const rail = buildBoxRibbon(samples, run, lat, 0.62, 0.09, 0.3, false);
        this._addMesh(rail, this.materials.steel, `${road.id}-rail-${side}`, false, false);
        // Collision segments every 3 samples.
        for (let k = 0; k < run.length - 1; k += 3) {
          const s0 = samples[run[k]];
          const s1 = samples[run[Math.min(run.length - 1, k + 3)]];
          this.colliders.push({
            type: 'seg', ax: s0.x + s0.rx * lat, az: s0.z + s0.rz * lat, ay: s0.y,
            bx: s1.x + s1.rx * lat, bz: s1.z + s1.rz * lat, by: s1.y,
            radius, top: 0.95, bounce: 0.28,
          });
        }
      }
    };

    const kings = this.roads.roadById.get('kingsway');
    const vx = VILLAGE.center[0], vz = VILLAGE.center[1];
    // Outer (left) guardrail along the highway, excluding village, bridge and junctions.
    addRail(kings, 1, (s) => {
      if (s.bridge) return true;
      if ((s.x - vx) ** 2 + (s.z - vz) ** 2 < 360 * 360) return true;
      if (this._nearJunction(s.x, s.z, 30)) return true;
      return false;
    });
    // Right side rail on fast northern sweep where the hillside falls away.
    addRail(kings, -1, (s) => {
      if (s.bridge) return true;
      if (this._nearJunction(s.x, s.z, 34)) return true;
      const distVillage = Math.hypot(s.x - vx, s.z - vz);
      if (distVillage < 380) return true;
      // Only on the northern half of the loop (higher speed sweepers).
      if (s.z > 300) return true;
      return false;
    });

    const pass = this.roads.roadById.get('ridgeline-pass');
    addRail(pass, -1, (s) => this._nearJunction(s.x, s.z, 36));
    addRail(pass, 1, (s) => {
      if (this._nearJunction(s.x, s.z, 36)) return true;
      // Intermittent cliff-side protection: every sample where s > 260.
      return s.s < 250;
    });

    if (postMatrices.length) {
      const geo = new THREE.BoxGeometry(0.11, 0.72, 0.14);
      const posts = new THREE.InstancedMesh(geo, this.materials.post, postMatrices.length);
      for (let i = 0; i < postMatrices.length; i++) posts.setMatrixAt(i, postMatrices[i]);
      posts.instanceMatrix.needsUpdate = true;
      posts.castShadow = false;
      posts.receiveShadow = false;
      posts.frustumCulled = false;
      posts.name = 'guardrail-posts';
      this.group.add(posts);
      this.postCount = postMatrices.length;
    }
  }

  updateWetness(wet) {
    if (Math.abs(wet - this.wetness) < 0.01) return;
    this.wetness = wet;
    for (const m of this.asphaltMaterials) {
      m.roughness = 0.86 - wet * 0.5;
      m.color.setScalar(1 - wet * 0.12);
    }
  }
}
