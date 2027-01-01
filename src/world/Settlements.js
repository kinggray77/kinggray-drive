// Buildings (instanced houses, barns, village + farmsteads + landmarks),
// roadside signs and their colliders.

import * as THREE from 'three';
import { WORLD, yawFromDirection, clamp } from './Geo.js';
import { VILLAGE, FIELD_DEFS, POIS, fieldAt, insideAnyField } from './WorldLayout.js';
import { makeFacadeTexture, makeRoofTexture, makeSignTexture } from '../render/Textures.js';
import { rawSlope } from './HeightField.js';

function makeRoofGeometry() {
  // Gabled roof prism: footprint 1×1, ridge height 1, ridge runs along Z.
  const pos = [];
  const uv = [];
  const push = (x, y, z, u, v) => { pos.push(x, y, z); uv.push(u, v); };
  // Left slope (x from -0.5 to 0).
  push(-0.56, 0, 0.56, 0, 0); push(0, 1, 0.56, 0.5, 1); push(0, 1, -0.56, 0.5, 0);
  push(-0.56, 0, 0.56, 0, 0); push(0, 1, -0.56, 0.5, 0); push(-0.56, 0, -0.56, 0, 1);
  // Right slope (x from 0 to 0.5).
  push(0, 1, 0.56, 0.5, 0); push(0.56, 0, 0.56, 0, 1); push(0.56, 0, -0.56, 0, 0);
  push(0, 1, 0.56, 0.5, 0); push(0.56, 0, -0.56, 0, 0); push(0, 1, -0.56, 0.5, 1);
  // Gable ends.
  push(-0.5, 0, 0.5, 0, 0); push(0.5, 0, 0.5, 1, 0); push(0, 1, 0.5, 0.5, 1);
  push(0.5, 0, -0.5, 1, 0); push(-0.5, 0, -0.5, 0, 0); push(0, 1, -0.5, 0.5, 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  const nor = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    // Smooth-ish outward normal approximated by face normals via computeVertexNormals below.
  }
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

export class Settlements {
  constructor(scene, sampler, settings, renderer) {
    this.scene = scene;
    this.sampler = sampler;
    this.roads = sampler.roads;
    this.settings = settings;
    this.renderer = renderer;
    this.group = new THREE.Group();
    this.group.name = 'settlements';
    scene.add(this.group);
    this.colliders = [];
    this.wheel = null;
    this.buildingCount = 0;

    const aniso = Math.min(renderer ? renderer.maxAnisotropy : 1, 4);
    this.texHouse = makeFacadeTexture(aniso, 'house');
    this.texBarn = makeFacadeTexture(aniso, 'barn');
    this.texRoof = makeRoofTexture(aniso);
    this.matHouse = new THREE.MeshStandardMaterial({ map: this.texHouse, roughness: 0.9, metalness: 0.0 });
    this.matBarn = new THREE.MeshStandardMaterial({ map: this.texBarn, roughness: 0.92, metalness: 0.0 });
    this.matRoof = new THREE.MeshStandardMaterial({ map: this.texRoof, roughness: 0.86, metalness: 0.0, color: 0xffffff });
    this.matBarnRoof = new THREE.MeshStandardMaterial({ map: this.texRoof, roughness: 0.9, metalness: 0.0, color: 0x8f8f8f });
    this.matChimney = new THREE.MeshStandardMaterial({ color: 0x6c5a50, roughness: 0.95 });

    this.houses = [];
    this.barns = [];
    this._placeBuildings();
    this._buildInstances();
    this._buildSigns();
  }

  _roadDist(x, z) {
    const h = this.roads.nearestRoad(x, z, { scan: true });
    return h ? { dist: h.dist, hw: h.seg.halfWidth, hit: h } : { dist: Infinity, hw: 0, hit: null };
  }

  _validSpot(x, z, roadClear = 7, fieldMargin = 1.5) {
    if (insideAnyField(x, z, fieldMargin)) return false;
    const rd = this._roadDist(x, z);
    if (rd.dist < rd.hw + roadClear) return false;
    const h = this.sampler.heightAt(x, z);
    if (h < WORLD.waterLevel + 1.4) return false;
    if (rawSlope(x, z, 3) > 0.42) return false;
    return true;
  }

  _placeBuildings() {
    const houses = this.houses, barns = this.barns;
    const addHouse = (x, z, yaw, opts = {}) => {
      const w = opts.w || 9.2, h = opts.h || 3.5, d = opts.d || 7.8, roof = opts.roof || 2.5;
      const y = this.sampler.heightAt(x, z) - 0.35;
      houses.push({ x, y, z, yaw, w, h, d, roof, chimney: opts.chimney !== false });
      this.colliders.push({ type: 'obb', x, z, yaw, hx: w * 0.5, hz: d * 0.5, y, height: h + roof, kind: 'house' });
      this.buildingCount++;
    };
    const addBarn = (x, z, yaw, opts = {}) => {
      const w = opts.w || 15, h = opts.h || 5.6, d = opts.d || 9.6, roof = opts.roof || 3.3;
      const y = this.sampler.heightAt(x, z) - 0.4;
      barns.push({ x, y, z, yaw, w, h, d, roof });
      this.colliders.push({ type: 'obb', x, z, yaw, hx: w * 0.5, hz: d * 0.5, y, height: h + roof, kind: 'barn' });
      this.buildingCount++;
    };

    // --- Alder's Rest: houses lining the village lane -------------------------
    const lane = this.roads.roadById.get('alder-lane');
    const n = lane.sampleCount;
    const vc = VILLAGE.center;
    let idx = 8;
    let side = 1;
    let placedAlong = 0;
    while (idx < n - 8 && placedAlong < 22) {
      const s = lane.samples[idx];
      const distV = Math.hypot(s.x - vc[0], s.z - vc[1]);
      if (distV < VILLAGE.radius + 10) {
        const yaw = yawFromDirection(s.tx, s.tz);
        for (const [latOff, rowChance] of [[9.2, 1.0], [22.5, 0.55]]) {
          const off = side * (lane.halfWidth + latOff);
          const x = s.x + s.rx * off, z = s.z + s.rz * off;
          if (!this._validSpot(x, z, 5.0, 1.5)) continue;
          // Deterministic pseudo-random gate for the back row.
          const gate = Math.abs(Math.sin(idx * 12.9898 + side * 4.1));
          if (gate > rowChance) continue;
          addHouse(x + (gate - 0.5) * 1.5, z + (gate - 0.5) * 1.5, yaw + (side > 0 ? Math.PI : 0) + Math.PI * 0.5,
            { w: 8.6 + (idx % 3) * 0.6, d: 7.6 + (idx % 2) * 0.8, h: 3.4 + (idx % 2) * 0.5, roof: 2.4 + (idx % 3) * 0.2 });
          placedAlong++;
        }
      }
      side = -side;
      idx += 9;
    }

    // A couple of farm cottages at the village edge.
    const extraHouses = [
      { x: -244, z: 186, yaw: 0.35, w: 9.4, d: 8.0, h: 3.6 },
      { x: -160, z: 92, yaw: -0.45, w: 8.8, d: 7.6, h: 3.4 },
    ];
    for (const h of extraHouses) {
      if (this._validSpot(h.x, h.z, 5.5, 1.2)) addHouse(h.x, h.z, h.yaw, h);
    }

    // --- Farmsteads ----------------------------------------------------------
    for (let fi = 0; fi < FIELD_DEFS.length; fi++) {
      const f = FIELD_DEFS[fi];
      const c = Math.cos(f.rot), s = Math.sin(f.rot);
      const sides = [
        { lx: f.w * 0.5 + 13, lz: f.d * 0.12, yaw: Math.PI * 0.5 },
        { lx: -f.w * 0.5 - 13, lz: -f.d * 0.1, yaw: Math.PI * 0.5 },
        { lx: 0, lz: f.d * 0.5 + 13, yaw: 0 },
        { lx: 0, lz: -f.d * 0.5 - 13, yaw: 0 },
      ];
      // Rotate side preference per farm for variety.
      const order = [0, 2, 1, 3].map((k) => sides[(k + fi) % 4]);
      let barnSpot = null;
      for (const sd of order) {
        const x = f.cx + sd.lx * c + sd.lz * s;
        const z = f.cz - sd.lx * s + sd.lz * c;
        if (!this._validSpot(x, z, 8.5, 2.5)) continue;
        barnSpot = { x, z, yaw: sd.yaw + f.rot };
        break;
      }
      if (!barnSpot) {
        // Fallback: guaranteed quiet spot west of the field.
        barnSpot = { x: f.cx - f.w * 0.5 - 14, z: f.cz, yaw: f.rot };
      }
      addBarn(barnSpot.x, barnSpot.z, barnSpot.yaw + Math.PI * 0.5);
      // Farmhouse set 19m to the side of the barn.
      for (const shift of [19, -19, 24, -24]) {
        const hx = barnSpot.x + Math.cos(barnSpot.yaw + Math.PI * 0.5) * shift;
        const hz = barnSpot.z + Math.sin(barnSpot.yaw + Math.PI * 0.5) * shift;
        if (this._validSpot(hx, hz, 7, 2.0)) {
          addHouse(hx, hz, barnSpot.yaw + (shift > 0 ? Math.PI : 0), { w: 9.8, d: 8.2, h: 3.7, roof: 2.6 });
          break;
        }
      }
    }

    // --- Eagle's Rest overlook lodge ------------------------------------------
    const pass = this.roads.roadById.get('ridgeline-pass');
    const pe = pass.samples[pass.sampleCount - 4];
    const lodgeCandidates = [
      { x: pe.x + pe.rx * (pe.halfWidth + 13) + 4, z: pe.z + pe.rz * (pe.halfWidth + 13) + 4, yaw: yawFromDirection(pe.tx, pe.tz) + Math.PI * 0.5 },
      { x: pe.x - pe.rx * (pe.halfWidth + 15), z: pe.z - pe.rz * (pe.halfWidth + 15), yaw: yawFromDirection(pe.tx, pe.tz) - Math.PI * 0.5 },
      { x: pe.x + 16, z: pe.z + 16, yaw: 0.4 },
    ];
    for (const c of lodgeCandidates) {
      if (!this._validSpot(c.x, c.z, 6, 1.0)) continue;
      addHouse(c.x, c.z, c.yaw, { w: 13.5, d: 9.8, h: 5.2, roof: 3.0 });
      // Small outbuilding / lookout hut nearby.
      const hx = c.x + Math.cos(c.yaw) * 18, hz = c.z - Math.sin(c.yaw) * 18;
      if (this._validSpot(hx, hz, 5, 0.5)) addHouse(hx, hz, c.yaw + 0.35, { w: 6.6, d: 6.0, h: 3.1, roof: 2.2 });
      break;
    }

    // --- Old Mill at the river ford -------------------------------------------
    const trail = this.roads.roadById.get('old-mill-trail');
    // Find a trail sample on the east bank near the ford.
    let millIdx = 8;
    for (let i = 4; i < 30; i++) {
      const s = trail.samples[i];
      if (s.x > 590 && s.x < 640) { millIdx = i; break; }
    }
    const ms = trail.samples[millIdx];
    const millCandidates = [
      { x: ms.x + ms.rx * (trail.halfWidth + 10.5), z: ms.z + ms.rz * (trail.halfWidth + 10.5), yaw: yawFromDirection(ms.tx, ms.tz) + Math.PI * 0.5 },
      { x: ms.x - ms.rx * (trail.halfWidth + 11), z: ms.z - ms.rz * (trail.halfWidth + 11), yaw: yawFromDirection(ms.tx, ms.tz) - Math.PI * 0.5 },
    ];
    let millPlaced = false;
    for (const c of millCandidates) {
      if (this._validSpot(c.x, c.z, 5.5, 1.0)) {
        addHouse(c.x, c.z, c.yaw, { w: 10.4, d: 8.4, h: 4.2, roof: 2.8 });
        // Water wheel on the river-facing side (decorative, helper Y-scaled cylinder).
        const wheelX = c.x - Math.sin(c.yaw + Math.PI * 0.5) * 5.4;
        const wheelZ = c.z - Math.cos(c.yaw + Math.PI * 0.5) * 5.4;
        const wy = this.sampler.heightAt(wheelX, wheelZ) - 0.4;
        const wheelGeo = new THREE.CylinderGeometry(2.3, 2.3, 0.45, 16, 1, false);
        wheelGeo.rotateZ(Math.PI / 2);
        const wheelMat = new THREE.MeshStandardMaterial({ color: 0x5a4331, roughness: 0.9 });
        this.wheel = new THREE.Mesh(wheelGeo, wheelMat);
        this.wheel.position.set(wheelX, wy + 1.2, wheelZ);
        this.wheel.rotation.y = c.yaw;
        this.wheel.castShadow = this.settings.get('shadowQuality') > 0;
        this.group.add(this.wheel);
        // Spokes visual (thin boxes parented to the wheel).
        for (let k = 0; k < 4; k++) {
          const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.12, 4.2, 0.14), wheelMat);
          spoke.rotation.x = (k * Math.PI) / 4;
          this.wheel.add(spoke);
        }
        millPlaced = true;
        break;
      }
    }
    if (!millPlaced) {
      addHouse(612, 664, 0.7, { w: 10.4, d: 8.4, h: 4.2, roof: 2.8 });
    }
    // A small barn behind the mill.
    if (this._validSpot(640, 640, 6, 1)) addBarn(640, 640, 1.1, { w: 11, h: 4.4, d: 8 });
  }

  _buildInstances() {
    const dummy = new THREE.Object3D();
    const sq = this.settings.get('shadowQuality');
    const shadows = sq > 0;
    const bodyGeo = new THREE.BoxGeometry(1, 1, 1);
    bodyGeo.translate(0, 0.5, 0);
    const roofGeo = makeRoofGeometry();
    const chimneyGeo = new THREE.BoxGeometry(0.72, 1.5, 0.72);
    chimneyGeo.translate(0, 0.75, 0);

    // Houses.
    const hc = this.houses.length;
    this.houseBodies = new THREE.InstancedMesh(bodyGeo, this.matHouse, hc);
    this.houseRoofs = new THREE.InstancedMesh(roofGeo, this.matRoof, hc);
    const chimneys = [];
    for (let i = 0; i < hc; i++) {
      const h = this.houses[i];
      dummy.position.set(h.x, h.y, h.z);
      dummy.rotation.set(0, h.yaw, 0);
      dummy.scale.set(h.w, h.h, h.d);
      dummy.updateMatrix();
      this.houseBodies.setMatrixAt(i, dummy.matrix);
      dummy.position.set(h.x, h.y + h.h, h.z);
      dummy.scale.set(h.w + 0.9, h.roof, h.d + 0.9);
      dummy.updateMatrix();
      this.houseRoofs.setMatrixAt(i, dummy.matrix);
      if (h.chimney) {
        const off = { x: (i % 2 ? 0.26 : -0.24) * h.w, z: 0.18 * h.d };
        const cx = h.x + off.x * Math.cos(h.yaw) + off.z * Math.sin(h.yaw);
        const cz = h.z - off.x * Math.sin(h.yaw) + off.z * Math.cos(h.yaw);
        chimneys.push({ x: cx, y: h.y + h.h + h.roof * 0.62, z: cz, yaw: h.yaw });
      }
    }
    this.houseBodies.castShadow = shadows; this.houseBodies.receiveShadow = shadows;
    this.houseRoofs.castShadow = shadows; this.houseRoofs.receiveShadow = shadows;
    this.houseBodies.computeBoundingSphere(); this.houseRoofs.computeBoundingSphere();
    this.group.add(this.houseBodies, this.houseRoofs);

    const chimneyMesh = new THREE.InstancedMesh(chimneyGeo, this.matChimney, Math.max(1, chimneys.length));
    for (let i = 0; i < chimneys.length; i++) {
      const c = chimneys[i];
      dummy.position.set(c.x, c.y, c.z); dummy.rotation.set(0, c.yaw, 0); dummy.scale.set(1, 1, 1);
      dummy.updateMatrix(); chimneyMesh.setMatrixAt(i, dummy.matrix);
    }
    chimneyMesh.count = chimneys.length;
    chimneyMesh.castShadow = shadows; chimneyMesh.frustumCulled = false;
    this.group.add(chimneyMesh);

    // Barns.
    const bc = this.barns.length;
    if (bc > 0) {
      this.barnBodies = new THREE.InstancedMesh(bodyGeo, this.matBarn, bc);
      this.barnRoofs = new THREE.InstancedMesh(roofGeo, this.matBarnRoof, bc);
      for (let i = 0; i < bc; i++) {
        const b = this.barns[i];
        dummy.position.set(b.x, b.y, b.z); dummy.rotation.set(0, b.yaw, 0); dummy.scale.set(b.w, b.h, b.d);
        dummy.updateMatrix(); this.barnBodies.setMatrixAt(i, dummy.matrix);
        dummy.position.set(b.x, b.y + b.h, b.z); dummy.scale.set(b.w + 1.0, b.roof, b.d + 1.0);
        dummy.updateMatrix(); this.barnRoofs.setMatrixAt(i, dummy.matrix);
      }
      this.barnBodies.castShadow = shadows; this.barnBodies.receiveShadow = shadows;
      this.barnRoofs.castShadow = shadows; this.barnRoofs.receiveShadow = shadows;
      this.barnBodies.computeBoundingSphere(); this.barnRoofs.computeBoundingSphere();
      this.group.add(this.barnBodies, this.barnRoofs);
    }
  }

  _addSign(roadId, s, side, title, sub, bg, fg, opts = {}) {
    const road = this.roads.roadById.get(roadId);
    const pose = this.roads.getPoseOnRoad(roadId, s);
    const laneSamples = road.samples;
    // Nearest sample for lateral normal.
    let bi = 0, bd = Infinity;
    for (let i = 0; i < laneSamples.length; i++) {
      const p = laneSamples[i];
      const d = (p.x - pose.x) ** 2 + (p.z - pose.z) ** 2;
      if (d < bd) { bd = d; bi = i; }
    }
    const sm = laneSamples[bi];
    const offset = side * (sm.halfWidth + (opts.offset || 3.4));
    const x = sm.x + sm.rx * offset;
    const z = sm.z + sm.rz * offset;
    const y = this.sampler.heightAt(x, z);
    const w = opts.w || 3.2, h = opts.h || 2.0;
    const tex = makeSignTexture(title, bg, fg, sub);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82, metalness: 0.05 });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    // Face traffic approaching along +s (normal opposite to travel direction).
    const yaw = Math.atan2(-sm.tx, -sm.tz) + (opts.faceBack ? Math.PI : 0);
    mesh.position.set(x, y + 2.55, z);
    mesh.rotation.y = yaw;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.castShadow = false;
    this.group.add(mesh);
    // Backing plate.
    const back = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.07), this.matChimney);
    back.position.set(x, y + 2.55, z);
    back.rotation.y = yaw;
    back.translateZ(-0.045);
    back.matrixAutoUpdate = false;
    back.updateMatrix();
    this.group.add(back);
    // Two posts per sign.
    for (const px of [-w * 0.36, w * 0.36]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.11, 2.6 + h * 0.1, 0.11), this.matChimney);
      const ox = Math.cos(yaw) * px, oz = -Math.sin(yaw) * px;
      post.position.set(x + ox, y + 1.3 + h * 0.05, z + oz);
      post.rotation.y = yaw;
      post.matrixAutoUpdate = false;
      post.updateMatrix();
      this.group.add(post);
    }
    this.colliders.push({ type: 'circle', x, z, y, r: 0.35, top: y + 3.4, kind: 'sign' });
  }

  _buildSigns() {
    // Welcome board just ahead of the starting grid on Kingsway.
    const start = this.roads.getStartPose();
    const kings = this.roads.roadById.get('kingsway');
    const s0 = start.s + 62;
    this._addSign('kingsway', s0, -1, 'AURELIA VALLEY', 'KINGGRAY DRIVE', '#1a2a22', '#f3eee2', { w: 4.6, h: 2.5, offset: 4.0 });
    // Around the loop and landmarks.
    const vS = kings.samples[kings.sampleCount - 1];
    const findS = (road, x, z) => {
      let bi = 0, bd = Infinity;
      for (let i = 0; i < road.sampleCount; i++) {
        const p = road.samples[i];
        const d = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (d < bd) { bd = d; bi = i; }
      }
      return road.samples[bi].s;
    };
    this._addSign('alder-lane', 95, 1, "ALDER'S REST", 'Village & Farmland', '#263a2c', '#f1e8d4', { w: 3.2, h: 1.9 });
    this._addSign('old-mill-trail', 40, -1, 'OLD MILL FORD', 'Shallow river crossing', '#4a3a22', '#f4e8cf', { w: 3.0, h: 1.8, offset: 2.8 });
    const passS = findS(this.roads.roadById.get('ridgeline-pass'), 800, -480);
    this._addSign('ridgeline-pass', passS + 30, 1, 'RIDGELINE PASS', 'Eagle\'s Rest · 7 km', '#22303e', '#efe9da', { w: 3.2, h: 1.9, offset: 3.0 });
    this._addSign('kingsway', findS(kings, 640, 880) - 70, 1, 'MIRRORWATER BRIDGE', 'River crossing', '#22303e', '#efe9da', { w: 3.4, h: 1.9 });
    // Eagle's Rest marker at the end of the pass.
    this._addSign('ridgeline-pass', this.roads.roadById.get('ridgeline-pass').length - 55, -1, "EAGLE'S REST", 'Scenic overlook', '#3a2c22', '#f4ead8', { w: 3.0, h: 1.8, offset: 3.0 });
  }

  update(dt) {
    if (this.wheel) this.wheel.rotation.x += dt * 0.55;
  }

  getStats() {
    return { buildings: this.buildingCount, houses: this.houses.length, barns: this.barns.length };
  }
}
