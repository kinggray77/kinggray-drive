// Kestrel Vanta GT — original procedural sports coupe.
// Lofted body with cut wheel arches, glass canopy, floating roof, aero parts,
// detailed wheels (tyre, multi-spoke rim, brake disc + caliper), working
// headlights / tail lights / brake lights / reverse light and body motion.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PAINTS } from '../core/Settings.js';
import { clamp, damp } from '../world/Geo.js';

const TA = 1.31, TB = 1.39, TRACK = 1.64, WHEEL_R = 0.35;

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// Loft builder with per-face outward orientation.
// ---------------------------------------------------------------------------
function addOrientedTri(pos, idx, a, b, c, ox, oy, oz) {
  const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
  const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
  const cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const mx = (ax + bx + cx) / 3 - ox, my = (ay + by + cy) / 3 - oy, mz = (az + bz + cz) / 3 - oz;
  if (nx * mx + ny * my + nz * mz >= 0) idx.push(a, b, c);
  else idx.push(a, c, b);
}

function buildLoft(rings, centers, { capStart = false, capEnd = false } = {}) {
  const count = rings[0].length;
  const R = rings.length;
  const pos = [];
  for (const ring of rings) for (const p of ring) pos.push(p[0], p[1], p[2]);
  const idx = [];
  for (let r = 0; r < R - 1; r++) {
    for (let k = 0; k < count; k++) {
      const k2 = (k + 1) % count;
      const a = r * count + k, b = r * count + k2, c = (r + 1) * count + k, d = (r + 1) * count + k2;
      const ox = (centers[r][0] + centers[r + 1][0]) * 0.5;
      const oy = (centers[r][1] + centers[r + 1][1]) * 0.5;
      const oz = (centers[r][2] + centers[r + 1][2]) * 0.5;
      addOrientedTri(pos, idx, a, b, d, ox, oy, oz);
      addOrientedTri(pos, idx, a, d, c, ox, oy, oz);
    }
  }
  if (capStart) {
    const cIdx = pos.length / 3;
    pos.push(centers[0][0], centers[0][1], centers[0][2]);
    const ox = centers[0][0], oy = centers[0][1], oz = centers[0][2];
    // Outward direction = away from ring 1 along the loft axis.
    const dx = ox - centers[1][0], dy = oy - centers[1][1], dz = oz - centers[1][2];
    for (let k = 0; k < count; k++) {
      const a = k, b = (k + 1) % count;
      // Use a point far along outward axis as reference.
      const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
      const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
      const ux = ax - ox, uy = ay - oy, uz = az - oz;
      const vx = bx - ox, vy = by - oy, vz = bz - oz;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (nx * dx + ny * dy + nz * dz >= 0) idx.push(cIdx, a, b);
      else idx.push(cIdx, b, a);
    }
  }
  if (capEnd) {
    const r = R - 1;
    const cIdx = pos.length / 3;
    pos.push(centers[r][0], centers[r][1], centers[r][2]);
    const ox = centers[r][0], oy = centers[r][1], oz = centers[r][2];
    const dx = ox - centers[r - 1][0], dy = oy - centers[r - 1][1], dz = oz - centers[r - 1][2];
    for (let k = 0; k < count; k++) {
      const a = r * count + k, b = r * count + (k + 1) % count;
      const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
      const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
      const ux = ax - ox, uy = ay - oy, uz = az - oz;
      const vx = bx - ox, vy = by - oy, vz = bz - oz;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (nx * dx + ny * dy + nz * dz >= 0) idx.push(cIdx, a, b);
      else idx.push(cIdx, b, a);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function prepForMerge(geo) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
  }
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------
// Body loft rings.
// ---------------------------------------------------------------------------
const BODY_STATIONS = [
  // z,     hw,   yb,   yt,   tumble
  [-2.27, 0.56, 0.33, 0.47, 0.10],
  [-2.21, 0.75, 0.26, 0.54, 0.10],
  [-2.08, 0.89, 0.21, 0.63, 0.09],
  [-1.88, 0.96, 0.18, 0.70, 0.08],
  [-1.66, 0.995, 0.16, 0.75, 0.07],
  [-1.31, 1.01, 0.15, 0.78, 0.07],
  [-0.96, 0.95, 0.15, 0.79, 0.08],
  [-0.55, 0.93, 0.16, 0.82, 0.08],
  [0.0, 0.93, 0.16, 0.84, 0.09],
  [0.55, 0.96, 0.16, 0.86, 0.09],
  [0.94, 1.0, 0.17, 0.89, 0.09],
  [1.39, 1.02, 0.18, 0.91, 0.08],
  [1.72, 1.0, 0.20, 0.89, 0.08],
  [1.96, 0.94, 0.24, 0.85, 0.09],
  [2.14, 0.84, 0.29, 0.80, 0.10],
  [2.24, 0.70, 0.36, 0.72, 0.12],
];

function archFactor(z, y) {
  let cut = 0;
  for (const zc of [-TA, TB]) {
    const dz = Math.abs(z - zc);
    if (dz < 0.56) {
      const m = 1 - smoothstep(0.43, 0.57, dz);
      const below = 1 - smoothstep(0.63, 0.75, y);
      cut = Math.max(cut, m * below);
    }
  }
  return cut;
}

function makeBodyRing(st) {
  const [z, hw, yb, yt, tb] = st;
  const h = yt - yb;
  const bw = 0.86;
  // Right half profile, bottom centre → top centre.
  const half = [
    [0, yb],
    [hw * 0.5 * bw, yb],
    [hw * 0.9 * bw, yb + 0.012 + 0.035 * h],
    [hw * 0.99 * bw, yb + 0.15 * h],
    [hw * 1.0, yb + 0.36 * h],
    [hw * 1.0, yb + 0.58 * h],
    [hw * (1 - 0.3 * tb), yb + 0.78 * h],
    [hw * (1 - 0.72 * tb), yb + 0.93 * h],
    [hw * (1 - tb) * 0.62, yt],
    [0, yt],
  ];
  const ring = [];
  for (let i = 0; i < half.length; i++) {
    const [px, py] = half[i];
    const f = 1 - archFactor(z, py) * 0.36;
    // Tuck the very bottom in slightly for a cleaner sill.
    ring.push([px * f, py, z]);
  }
  for (let i = half.length - 2; i >= 1; i--) {
    const [px, py] = half[i];
    const f = 1 - archFactor(z, py) * 0.36;
    ring.push([-px * f, py, z]);
  }
  return ring;
}

function buildBodyGeometry() {
  const rings = BODY_STATIONS.map(makeBodyRing);
  const centers = BODY_STATIONS.map((s) => [0, (s[2] + s[3]) * 0.5 + 0.04, s[0]]);
  return buildLoft(rings, centers, { capStart: true, capEnd: true });
}

// --- Greenhouse (glass canopy) ---------------------------------------------
const CANOPY_STATIONS = [
  // z,    hw,   yb,   yt
  [-0.88, 0.775, 0.795, 0.85],
  [-0.60, 0.75, 0.80, 0.985],
  [-0.30, 0.715, 0.80, 1.105],
  [0.00, 0.685, 0.80, 1.19],
  [0.40, 0.68, 0.81, 1.22],
  [0.78, 0.69, 0.83, 1.155],
  [1.06, 0.72, 0.85, 1.04],
  [1.28, 0.76, 0.86, 0.90],
];

function superRing(z, hw, yb, yt, segments = 20, startA = 0, endA = Math.PI * 2, expand = 1) {
  const cy = (yb + yt) * 0.5;
  const hy = (yt - yb) * 0.5;
  const out = [];
  const closed = Math.abs(endA - startA - Math.PI * 2) < 1e-6;
  const n = closed ? segments : segments + 1;
  for (let i = 0; i < n; i++) {
    const a = startA + ((endA - startA) * i) / segments;
    const c = Math.cos(a), s = Math.sin(a);
    const ex = 2.55;
    const x = Math.sign(c) * Math.pow(Math.abs(c), 2 / ex) * hw * expand;
    const y = cy + Math.sign(s) * Math.pow(Math.abs(s), 2 / ex) * hy * expand;
    out.push([x, y, z]);
  }
  return out;
}

function buildCanopyGeometry() {
  const rings = CANOPY_STATIONS.map(([z, hw, yb, yt]) => superRing(z, hw, yb, yt, 18, 0, Math.PI * 2, 1));
  const centers = CANOPY_STATIONS.map(([z, , yb, yt]) => [0, (yb + yt) * 0.5 - 0.05, z]);
  return buildLoft(rings, centers, { capStart: true, capEnd: true });
}

function buildRoofGeometry() {
  const stations = [
    [-0.26, 0.705, 0.80, 1.112],
    [0.02, 0.678, 0.80, 1.205],
    [0.40, 0.672, 0.81, 1.236],
    [0.72, 0.678, 0.83, 1.19],
    [0.86, 0.685, 0.84, 1.14],
  ];
  const a0 = Math.PI * 0.17, a1 = Math.PI * 0.83;
  const rings = stations.map(([z, hw, yb, yt]) => superRing(z, hw, yb, yt, 10, a0, a1, 1.025));
  const centers = stations.map(([z, hw, yb, yt]) => [0, (yb + yt) * 0.5 - 0.25, z]);
  const pos = [];
  const idx = [];
  const count = rings[0].length;
  for (const ring of rings) for (const p of ring) pos.push(p[0], p[1], p[2]);
  for (let r = 0; r < rings.length - 1; r++) {
    for (let k = 0; k < count - 1; k++) {
      const a = r * count + k, b = a + 1, c = (r + 1) * count + k, d = c + 1;
      const ox = 0, oy = (centers[r][1] + centers[r + 1][1]) * 0.5, oz = (stations[r][0] + stations[r + 1][0]) * 0.5;
      addOrientedTri(pos, idx, a, b, d, ox, oy, oz);
      addOrientedTri(pos, idx, a, d, c, ox, oy, oz);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

// --- Shared wheel geometries -------------------------------------------------
function buildWheelGeometries() {
  const rotX = (geo) => { geo.rotateZ(Math.PI / 2); return geo; };
  const tire = rotX(new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.27, 26, 1));
  // Rounded shoulders via a simple lathe-like secondary profile.
  const shoulder = rotX(new THREE.TorusGeometry(WHEEL_R - 0.032, 0.032, 6, 26));
  shoulder.rotateY(Math.PI / 2);
  const s1 = shoulder.clone(); s1.translate(0.105, 0, 0);
  const s2 = shoulder.clone(); s2.translate(-0.105, 0, 0);
  const tireAll = mergeGeometries([prepForMerge(tire), prepForMerge(s1), prepForMerge(s2)], false);

  const barrel = rotX(new THREE.CylinderGeometry(0.252, 0.252, 0.272, 22, 1, true));
  const lipGeoL = new THREE.TorusGeometry(0.252, 0.017, 6, 26); lipGeoL.rotateY(Math.PI / 2); lipGeoL.translate(-0.132, 0, 0);
  const lipGeoR = new THREE.TorusGeometry(0.252, 0.017, 6, 26); lipGeoR.rotateY(Math.PI / 2); lipGeoR.translate(0.132, 0, 0);
  const lips = mergeGeometries([prepForMerge(lipGeoL), prepForMerge(lipGeoR)], false);

  const hub = rotX(new THREE.CylinderGeometry(0.062, 0.062, 0.286, 12));
  const capL = rotX(new THREE.CylinderGeometry(0.036, 0.036, 0.30, 10));
  const hubs = mergeGeometries([prepForMerge(hub), prepForMerge(capL)], false);

  // Ten spokes (five twin pairs) on both faces + a web ring.
  const spokeParts = [];
  for (let side = -1; side <= 1; side += 2) {
    for (let k = 0; k < 5; k++) {
      const base = (k / 5) * Math.PI * 2;
      for (const off of [-0.105, 0.105]) {
        const g = new THREE.BoxGeometry(0.024, 0.255, 0.052);
        g.translate(0, 0.142, 0);
        g.rotateX(base + off);
        g.translate(side * 0.121, 0, 0);
        spokeParts.push(prepForMerge(g));
      }
    }
  }
  const spokes = mergeGeometries(spokeParts, false);

  const disc = rotX(new THREE.CylinderGeometry(0.195, 0.195, 0.03, 22));
  const discHub = rotX(new THREE.CylinderGeometry(0.085, 0.085, 0.075, 14));
  const discAll = mergeGeometries([prepForMerge(disc), prepForMerge(discHub)], false);

  const caliper = new THREE.BoxGeometry(0.085, 0.085, 0.18);
  caliper.translate(0, 0.155, 0);

  return { tireAll, barrel, lips, hubs, spokes, discAll, caliper };
}

function roundedBox(w, h, d, r = 0.03, seg = 2) {
  // Simple chamfered box via extruding a rounded rectangle is overkill; use a
  // subdivided box with softened normals for small trim parts.
  const g = new THREE.BoxGeometry(w, h, d, seg, seg, seg);
  return g;
}

export class CarModel {
  constructor(settings, scene) {
    this.settings = settings;
    this.root = new THREE.Group();
    this.root.name = 'kestrel-vanta';
    if (scene) scene.add(this.root);
    this.body = new THREE.Group();
    this.body.name = 'body';
    this.root.add(this.body);

    this.pitch = 0;
    this.roll = 0;
    this.heave = 0;
    this.headlightsOn = false;
    this.nightFactor = 0;
    this.gearR = false;
    this.braking = false;
    this.slipSpin = 0;
    this.spotlights = [];
    this.spotEnabled = false;
    this.quality = 'medium';

    this._makeMaterials();
    this._buildBody();
    this._buildInterior();
    this._buildWheels();
    this._buildLights();
    this.setPaint(settings.get('paint') || 'copper');
    this._buildShadowFlags();
  }

  _makeMaterials() {
    const m = this.materials = {};
    m.paint = new THREE.MeshPhysicalMaterial({
      color: 0xb85f26, metalness: 0.62, roughness: 0.3, clearcoat: 1.0, clearcoatRoughness: 0.06,
      envMapIntensity: 1.25,
    });
    m.carbon = new THREE.MeshStandardMaterial({ color: 0x15171a, metalness: 0.35, roughness: 0.42, envMapIntensity: 0.8 });
    m.carbonMatte = new THREE.MeshStandardMaterial({ color: 0x0d0e10, metalness: 0.1, roughness: 0.78 });
    m.glass = new THREE.MeshPhysicalMaterial({
      color: 0x0b1016, metalness: 0.35, roughness: 0.06, clearcoat: 1.0, clearcoatRoughness: 0.03,
      transparent: true, opacity: 0.82, envMapIntensity: 1.6, depthWrite: false,
    });
    m.chrome = new THREE.MeshStandardMaterial({ color: 0xd4d9de, metalness: 1.0, roughness: 0.14, envMapIntensity: 1.4 });
    m.darkChrome = new THREE.MeshStandardMaterial({ color: 0x4a4f55, metalness: 0.9, roughness: 0.25, envMapIntensity: 1.0 });
    m.tire = new THREE.MeshStandardMaterial({ color: 0x121316, metalness: 0.0, roughness: 0.9 });
    m.rim = new THREE.MeshStandardMaterial({ color: 0x23272c, metalness: 0.86, roughness: 0.28, envMapIntensity: 1.1 });
    m.rimFace = new THREE.MeshStandardMaterial({ color: 0xc3c9cf, metalness: 0.95, roughness: 0.2, envMapIntensity: 1.3 });
    m.disc = new THREE.MeshStandardMaterial({ color: 0x8b9096, metalness: 0.9, roughness: 0.38, envMapIntensity: 0.8 });
    m.caliper = new THREE.MeshStandardMaterial({ color: 0xd08332, metalness: 0.4, roughness: 0.35, envMapIntensity: 0.9 });
    m.liner = new THREE.MeshStandardMaterial({ color: 0x08090a, roughness: 0.95, metalness: 0.0, side: THREE.DoubleSide });

    m.head = new THREE.MeshStandardMaterial({
      color: 0xdfe6ea, emissive: 0xfff3d6, emissiveIntensity: 0.45, roughness: 0.25, metalness: 0.2,
    });
    m.drl = new THREE.MeshStandardMaterial({
      color: 0xf2f6fa, emissive: 0xd8ecff, emissiveIntensity: 0.8, roughness: 0.3, metalness: 0.1,
    });
    m.tail = new THREE.MeshStandardMaterial({
      color: 0x3d0808, emissive: 0xff1c1c, emissiveIntensity: 0.5, roughness: 0.3, metalness: 0.1,
    });
    m.brake = new THREE.MeshStandardMaterial({
      color: 0x450909, emissive: 0xff2418, emissiveIntensity: 0.55, roughness: 0.3, metalness: 0.1,
    });
    m.reverse = new THREE.MeshStandardMaterial({
      color: 0xd8d8d8, emissive: 0xffffff, emissiveIntensity: 0.0, roughness: 0.3, metalness: 0.1,
    });
    // Cockpit-only materials (hidden outside the cockpit camera).
    m.interior = new THREE.MeshStandardMaterial({ color: 0x15171a, metalness: 0.12, roughness: 0.82 });
    m.interiorTrim = new THREE.MeshStandardMaterial({ color: 0x2b3036, metalness: 0.72, roughness: 0.34, envMapIntensity: 0.7 });
    m.interiorPaint = new THREE.MeshStandardMaterial({ color: 0x2a2e33, metalness: 0.55, roughness: 0.4, envMapIntensity: 0.8 });
    m.screenTeal = new THREE.MeshStandardMaterial({ color: 0x0a1a1c, emissive: 0x2f9e96, emissiveIntensity: 0.42, roughness: 0.22, metalness: 0.1 });
    m.screenAmber = new THREE.MeshStandardMaterial({ color: 0x1d1408, emissive: 0xf0a14a, emissiveIntensity: 0.6, roughness: 0.25, metalness: 0.1 });
    m.screenRed = new THREE.MeshStandardMaterial({ color: 0x1f0808, emissive: 0xff5a3c, emissiveIntensity: 0.9, roughness: 0.3, metalness: 0.1 });
  }

  _mesh(geo, mat, parent = this.body, opts = {}) {
    const mesh = new THREE.Mesh(geo, mat);
    if (opts.pos) mesh.position.set(opts.pos[0], opts.pos[1], opts.pos[2]);
    if (opts.rot) mesh.rotation.set(opts.rot[0], opts.rot[1], opts.rot[2]);
    if (opts.scale) mesh.scale.set(opts.scale[0], opts.scale[1], opts.scale[2]);
    mesh.castShadow = opts.cast !== false;
    mesh.receiveShadow = false;
    parent.add(mesh);
    return mesh;
  }

  _buildBody() {
    const m = this.materials;
    const body = this.body;

    this.bodyMesh = this._mesh(buildBodyGeometry(), m.paint);
    this.bodyMesh.name = 'body-shell';

    // Glass canopy + floating roof.
    this.canopyMesh = this._mesh(buildCanopyGeometry(), m.glass, body, { cast: false });
    this.roofMesh = this._mesh(buildRoofGeometry(), m.paint, body);
    this.roofMesh.name = 'roof-skin';
    // Rear buttress / engine cover slats.
    this._mesh(new THREE.BoxGeometry(0.98, 0.035, 0.55), m.carbon, body, { pos: [0, 0.925, 1.38], rot: [0.115, 0, 0] });
    for (let i = 0; i < 4; i++) {
      this._mesh(new THREE.BoxGeometry(0.72, 0.02, 0.04), m.darkChrome, body, { pos: [0, 0.945 + i * 0.011, 1.22 + i * 0.095], rot: [0.115, 0, 0], cast: false });
    }

    // Wheel well liners (half cylinders over each wheel).
    for (const sx of [-1, 1]) {
      for (const zc of [-TA, TB]) {
        const g = new THREE.CylinderGeometry(0.395, 0.395, 0.34, 16, 1, true, 0, Math.PI);
        g.rotateZ(Math.PI / 2);
        // Cylinder theta start 0..PI covers upper half after rotating? orient & verify by placing.
        const liner = this._mesh(g, m.liner, body, { pos: [sx * 0.80, WHEEL_R, zc], cast: false });
        liner.rotation.x = 0;
        liner.rotation.y = 0;
      }
    }

    // Front splitter, side skirts, rear diffuser (carbon aero kit).
    this._mesh(roundedBox(1.82, 0.055, 0.46, 0.03, 1), m.carbon, body, { pos: [0, 0.175, -2.06] });
    this._mesh(roundedBox(1.9, 0.035, 0.2, 0.03, 1), m.carbonMatte, body, { pos: [0, 0.15, -2.2] });
    for (const sx of [-1, 1]) {
      this._mesh(roundedBox(0.09, 0.1, 1.86, 0.03, 1), m.carbon, body, { pos: [sx * 0.915, 0.175, 0.04] });
      // Front canards.
      this._mesh(roundedBox(0.24, 0.02, 0.14, 0.02, 1), m.carbon, body, { pos: [sx * 0.78, 0.25, -2.02], rot: [0.1, 0, sx * -0.12] });
      // Rear spats.
      this._mesh(roundedBox(0.1, 0.17, 0.36, 0.03, 1), m.carbon, body, { pos: [sx * 0.9, 0.24, 2.0] });
    }
    this._mesh(roundedBox(1.5, 0.1, 0.34, 0.03, 1), m.carbon, body, { pos: [0, 0.25, 2.16] });
    for (let i = -2; i <= 2; i++) {
      this._mesh(roundedBox(0.028, 0.17, 0.4, 0.02, 1), m.carbonMatte, body, { pos: [i * 0.27, 0.21, 2.19] });
    }

    // Front fascia: grille + intakes.
    this._mesh(roundedBox(1.0, 0.17, 0.14, 0.04, 1), m.carbonMatte, body, { pos: [0, 0.37, -2.245] });
    for (const sx of [-1, 1]) {
      this._mesh(roundedBox(0.3, 0.15, 0.12, 0.04, 1), m.carbonMatte, body, { pos: [sx * 0.64, 0.37, -2.18], rot: [0, sx * 0.32, 0] });
      this._mesh(roundedBox(0.035, 0.25, 0.55, 0.02, 1), m.carbonMatte, body, { pos: [sx * 0.975, 0.6, 0.72], rot: [0, 0, 0] });
      this._mesh(roundedBox(0.34, 0.06, 0.1, 0.02, 1), m.head, body, { pos: [sx * 0.63, 0.545, -2.14], rot: [0.3, sx * 0.32, sx * -0.05], cast: false });
      this._mesh(roundedBox(0.3, 0.022, 0.07, 0.01, 1), m.drl, body, { pos: [sx * 0.66, 0.5, -2.17], rot: [0.3, sx * 0.32, sx * -0.05], cast: false });
    }
    // Hood vents.
    for (const sx of [-1, 1]) {
      this._mesh(roundedBox(0.26, 0.02, 0.52, 0.02, 1), m.carbonMatte, body, { pos: [sx * 0.3, 0.805, -1.22], rot: [0.06, 0, 0], cast: false });
    }
    // Mirrors.
    for (const sx of [-1, 1]) {
      this._mesh(roundedBox(0.2, 0.035, 0.055, 0.01, 1), m.carbon, body, { pos: [sx * 0.94, 0.88, -0.62], rot: [0, 0, sx * 0.18] });
      this._mesh(roundedBox(0.21, 0.085, 0.14, 0.04, 1), m.paint, body, { pos: [sx * 1.04, 0.92, -0.6] });
      this._mesh(roundedBox(0.15, 0.055, 0.02, 0.01, 1), m.chrome, body, { pos: [sx * 1.04, 0.92, -0.53], cast: false });
    }

    // Rear wing.
    for (const sx of [-1, 1]) {
      this._mesh(roundedBox(0.055, 0.27, 0.24, 0.02, 1), m.carbon, body, { pos: [sx * 0.5, 0.99, 1.96], rot: [0.16, 0, 0] });
      this._mesh(roundedBox(0.035, 2.0 * 0.085, 0.4, 0.02, 1), m.carbon, body, { pos: [sx * 0.86, 1.115, 1.99] });
    }
    this._mesh(roundedBox(1.68, 0.045, 0.34, 0.03, 1), m.carbon, body, { pos: [0, 1.115, 2.0], rot: [0.13, 0, 0] });

    // Exhaust tips.
    for (const sx of [-1, 1]) {
      const g = new THREE.CylinderGeometry(0.058, 0.062, 0.18, 14, 1, true);
      g.rotateX(Math.PI / 2);
      this._mesh(g, m.chrome, body, { pos: [sx * 0.33, 0.345, 2.25], cast: false });
      const inner = new THREE.CylinderGeometry(0.048, 0.048, 0.17, 12, 1, true);
      inner.rotateX(Math.PI / 2);
      this._mesh(inner, m.carbonMatte, body, { pos: [sx * 0.33, 0.345, 2.25], cast: false });
    }

    // Badge / plate on the nose and tail.
    this._mesh(roundedBox(0.16, 0.05, 0.03, 0.01, 1), m.chrome, body, { pos: [0, 0.49, -2.255], rot: [0.22, 0, 0], cast: false });
    this._mesh(roundedBox(0.42, 0.12, 0.02, 0.01, 1), m.darkChrome, body, { pos: [0, 0.5, 2.25], cast: false });

    // Tail light bar + corners.
    this._mesh(roundedBox(1.36, 0.055, 0.05, 0.02, 1), m.tail, body, { pos: [0, 0.66, 2.238], cast: false });
    for (const sx of [-1, 1]) {
      this._mesh(roundedBox(0.05, 0.16, 0.05, 0.02, 1), m.tail, body, { pos: [sx * 0.69, 0.62, 2.235], cast: false });
      this._mesh(roundedBox(0.2, 0.065, 0.05, 0.02, 1), m.brake, body, { pos: [sx * 0.56, 0.755, 2.225], cast: false });
    }
    this._mesh(roundedBox(0.18, 0.06, 0.04, 0.015, 1), m.reverse, body, { pos: [0, 0.52, 2.25], cast: false });
  }

  // Minimal cockpit set for the interior camera: dash, binnacle, screens,
  // steering wheel and windscreen pillars. Hidden unless the cockpit camera is active.
  _buildInterior() {
    const m = this.materials;
    const g = new THREE.Group();
    g.name = 'interior';
    g.visible = false;
    this.body.add(g);
    this.interior = g;
    const add = (geo, mat, pos, rot = null) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(pos[0], pos[1], pos[2]);
      if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      g.add(mesh);
      return mesh;
    };

    // Dashboard slab and a soft-touch top pad. Kept low so the horizon stays
    // clear; from the driver eye these sit in the bottom fifth of the view.
    add(roundedBox(1.52, 0.1, 0.52, 0.04, 1), m.interior, [0, 0.892, -0.37], [-0.05, 0, 0]);
    add(roundedBox(1.48, 0.034, 0.26, 0.016, 1), m.interiorPaint, [0, 0.948, -0.25], [0.05, 0, 0]);
    add(roundedBox(1.4, 0.05, 0.08, 0.03, 1), m.interiorTrim, [0, 0.905, -0.115], [0, 0, 0]);

    // Instrument binnacle: a slim visor over a wide cluster display (driver is
    // on the left). The steering wheel rim overlaps the cluster's lower edge.
    add(roundedBox(0.34, 0.026, 0.11, 0.012, 1), m.interiorPaint, [-0.34, 1.082, -0.31], [0.22, 0, 0]);
    add(roundedBox(0.3, 0.13, 0.055, 0.022, 1), m.interior, [-0.34, 1.012, -0.305], [-0.12, 0, 0]);
    add(roundedBox(0.235, 0.07, 0.01, 0.008, 1), m.screenTeal, [-0.34, 1.026, -0.286], [-0.28, 0, 0]);
    // Amber + red arcs suggesting the rev counter and redline.
    add(roundedBox(0.05, 0.056, 0.012, 0.008, 1), m.screenAmber, [-0.252, 1.026, -0.291], [-0.28, 0, 0]);
    add(roundedBox(0.016, 0.044, 0.013, 0.006, 1), m.screenRed, [-0.27, 1.026, -0.292], [-0.28, 0, 0]);

    // Centre touchscreen angled toward the driver, dimmed so it doesn't glare.
    add(roundedBox(0.22, 0.125, 0.03, 0.018, 1), m.interior, [0.07, 0.982, -0.27], [-0.2, -0.32, -0.05]);
    add(roundedBox(0.18, 0.09, 0.012, 0.01, 1), m.screenTeal, [0.068, 0.985, -0.252], [-0.2, -0.32, -0.05]);
    add(roundedBox(0.36, 0.018, 0.03, 0.01, 1), m.interiorTrim, [0.46, 0.962, -0.17], [0.05, -0.1, 0]);

    // A-pillars follow the canopy rake from the cowl to the roof line.
    for (const sx of [-1, 1]) {
      const pillar = add(roundedBox(0.05, 0.055, 0.96, 0.025, 1), m.interior, [sx * 0.685, 1.03, -0.43], [0.36, 0, 0]);
      pillar.name = 'a-pillar';
    }

    // Steering wheel (tilted column); spins with the steering input.
    const wheel = new THREE.Group();
    wheel.position.set(-0.34, 0.915, -0.12);
    wheel.rotation.x = -0.36;
    g.add(wheel);
    this.steeringWheel = wheel;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.019, 8, 30), m.interior);
    wheel.add(rim);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.05, 0.045, 14), m.interiorTrim);
    hub.rotation.x = Math.PI / 2;
    hub.position.z = 0.01;
    wheel.add(hub);
    for (const a of [Math.PI * 0.5, Math.PI * 1.17, Math.PI * 1.83]) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.145, 0.02), m.interiorTrim);
      spoke.position.set(Math.cos(a) * 0.078, Math.sin(a) * 0.078, 0.004);
      spoke.rotation.z = a - Math.PI / 2;
      wheel.add(spoke);
    }
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.045, 0.042), m.screenRed);
    stripe.position.set(0, 0.15, 0.0);
    wheel.add(stripe);
    // Column shroud below the hub.
    add(roundedBox(0.13, 0.1, 0.26, 0.04, 1), m.interior, [-0.34, 0.89, -0.3], [-0.3, 0, 0]);
  }

  _buildWheels() {
    const m = this.materials;
    const wg = buildWheelGeometries();
    this.wheelGeos = wg;
    this.wheels = [];
    const defs = [
      { name: 'FL', x: TRACK * 0.5 + 0.012, z: -TA, front: true },
      { name: 'FR', x: -TRACK * 0.5 - 0.012, z: -TA, front: true },
      { name: 'RL', x: TRACK * 0.5 + 0.012, z: TB, front: false },
      { name: 'RR', x: -TRACK * 0.5 - 0.012, z: TB, front: false },
    ];
    for (const d of defs) {
      const pivot = new THREE.Group();
      pivot.name = `wheel-${d.name}`;
      pivot.position.set(d.x, WHEEL_R, d.z);
      this.root.add(pivot);
      const spinner = new THREE.Group();
      pivot.add(spinner);
      const add = (geo, mat) => {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = true;
        spinner.add(mesh);
        return mesh;
      };
      add(wg.tireAll, m.tire);
      add(wg.barrel, m.rim);
      add(wg.lips, m.rimFace);
      add(wg.spokes, m.rimFace);
      add(wg.hubs, m.rimFace);
      add(wg.discAll, m.disc);
      // Caliper (does not spin with the wheel).
      const cal = new THREE.Mesh(wg.caliper, m.caliper);
      cal.position.set(-Math.sign(d.x) * 0.04, 0, 0);
      cal.castShadow = false;
      pivot.add(cal);
      this.wheels.push({ ...d, pivot, spinner, caliper: cal, dy: 0 });
    }
  }

  _buildLights() {
    // Two real spotlights for night driving (enabled on medium+ presets).
    for (const sx of [-1, 1]) {
      const spot = new THREE.SpotLight(0xfff0d2, 0, 62, 0.46, 0.55, 1.3);
      spot.position.set(sx * 0.62, 0.62, -2.05);
      spot.target.position.set(sx * 0.9, -1.4, -26);
      this.body.add(spot);
      this.body.add(spot.target);
      this.spotlights.push(spot);
    }
    this._buildHeadlightPool();
  }

  // Additive light pool projected on the ground ahead of the car. It is the
  // only road illumination on Very Low / Low (no real spotlights there), and
  // a soft fill under the spotlights on the higher presets. One draw call.
  _buildHeadlightPool() {
    const size = 128;
    const cv = document.createElement('canvas');
    cv.width = size; cv.height = size;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(size, size);
    const data = img.data;
    const smooth = (a, b, x) => {
      const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    const POOL_LEN = 22;
    for (let y = 0; y < size; y++) {
      // v = 0 near the front bumper, v = 1 at the far end of the beam.
      const v = y / (size - 1);
      const spread = 0.4 + 0.58 * v;
      const fadeIn = smooth(0.0, 0.05, v);
      const fadeOut = Math.pow(1 - v, 0.9) * smooth(1.0, 0.82, v);
      for (let x = 0; x < size; x++) {
        const u = (x / (size - 1)) * 2 - 1;
        const lateral = 1 - smooth(spread * 0.2, spread, Math.abs(u));
        // Two bright lobes in front of each headlamp that merge into the wedge.
        const lobe = Math.exp(-Math.pow((Math.abs(u) - 0.2) / 0.16, 2)) * Math.pow(1 - v, 2.1) * 0.65;
        const val = Math.min(1, (lateral * 0.74 + lobe) * fadeIn * fadeOut);
        const i = (y * size + x) * 4;
        data[i] = 255;
        data[i + 1] = Math.round(226 + 18 * val);
        data[i + 2] = Math.round(176 + 44 * val);
        data[i + 3] = Math.round(val * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;

    const geo = new THREE.PlaneGeometry(11.0, POOL_LEN, 1, 1);
    const mat = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
      depthWrite: false, fog: false, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const pool = new THREE.Mesh(geo, mat);
    pool.name = 'headlight-pool';
    pool.rotation.x = -Math.PI / 2;
    this._poolLen = POOL_LEN;
    this._poolFront = 2.15; // metres ahead of the car origin where the beam starts
    // Centre of the tilted plane; update() raises it with the ground slope.
    pool.position.set(0, 0.06, -this._poolFront - POOL_LEN * 0.5);
    pool.renderOrder = 3;
    pool.visible = false;
    this.root.add(pool);
    this.headPool = pool;
    this._poolOpacity = 0;
    this._poolTarget = 0;
  }

  _buildShadowFlags() {
    for (const w of this.wheels) {
      for (const ch of w.spinner.children) ch.castShadow = true;
    }
  }

  setPaint(key) {
    const p = PAINTS[key] || PAINTS.copper;
    this.materials.paint.color.setHex(p.color);
    this.materials.caliper.color.set(p.accent);
    this.paintKey = key;
  }

  setEnvMap(tex) {
    const m = this.materials;
    for (const key of ['paint', 'carbon', 'glass', 'chrome', 'darkChrome', 'rim', 'rimFace', 'disc', 'caliper']) {
      m[key].envMap = tex;
      m[key].needsUpdate = true;
    }
  }

  applyQuality(preset) {
    this.quality = preset;
    const wantsSpots = (preset === 'medium' || preset === 'high' || preset === 'ultra');
    this.canUseSpots = wantsSpots;
    const sq = this.settings.get('shadowQuality');
    const cast = sq > 0;
    this.bodyMesh.castShadow = cast;
    this.canopyMesh.castShadow = false;
    for (const w of this.wheels) {
      w.spinner.children[0].castShadow = cast;
    }
    if (!wantsSpots) {
      for (const s of this.spotlights) s.intensity = 0;
      this.spotEnabled = false;
    }
  }

  setLights({ headlights, nighttime }) {
    this.headlightsOn = !!headlights;
    this.nightFactor = clamp(nighttime || 0, 0, 1);
    const m = this.materials;
    m.head.emissiveIntensity = this.headlightsOn ? 3.2 : 0.35;
    m.drl.emissiveIntensity = this.headlightsOn ? 2.4 : 0.35;
    const wantSpots = this.headlightsOn && this.canUseSpots && this.nightFactor > 0.3;
    for (const s of this.spotlights) {
      s.intensity = wantSpots ? 380 * (0.35 + this.nightFactor * 0.65) : 0;
    }
    this.spotEnabled = wantSpots;
    // Ground pool: replaces the spotlights on Very Low / Low, soft fill elsewhere.
    const poolOn = this.headlightsOn && this.nightFactor > 0.1;
    const poolStrength = this.canUseSpots ? 0.32 : 0.96;
    this._poolTarget = poolOn ? poolStrength * (0.3 + 0.7 * clamp(this.nightFactor, 0, 1)) : 0;
  }

  update(dt, physics, opts = {}) {
    const p = physics;
    this.root.position.set(p.x, p.y, p.z);
    this.root.rotation.y = p.yaw;

    // Body pitch / roll from terrain slopes + weight transfer.
    const slopePitch = Math.atan(p.pitchSlope);
    const slopeRoll = -Math.atan(p.rollSlope);
    const targetPitch = slopePitch * 0.92 + clamp(p.axSmooth * 0.0036, -0.042, 0.05);
    const targetRoll = slopeRoll * 0.9 - clamp(p.aySmooth * 0.0042, -0.062, 0.062);
    this.pitch = damp(this.pitch, targetPitch, 9, dt);
    this.roll = damp(this.roll, targetRoll, 9, dt);
    this.body.rotation.set(this.pitch, 0, this.roll);
    // Subtle aero/suspension heave at speed.
    const speedK = clamp(p.speed / 60, 0, 1);
    const heaveTarget = Math.sin(performance.now() * 0.006) * 0.002 * speedK;
    this.heave = damp(this.heave, heaveTarget, 8, dt);
    this.body.position.y = this.heave;

    // Wheel travel + steering + spin.
    const heights = [p.hFL, p.hFR, p.hRL, p.hRR];
    const extraSpin = (p.wheelSlipRear > 0.15 && p.throttle > 0.15) ? (p.wheelSlipRear * 14 + 9) * dt : 0;
    this.slipSpin += extraSpin;
    const rearSpinAngle = -(p.wheelSpinAngle + this.slipSpin);
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const targetDy = clamp(heights[i] - p.y, -0.16, 0.11);
      w.dy = damp(w.dy, targetDy, 18, dt);
      w.pivot.position.y = WHEEL_R + w.dy;
      if (w.front) w.pivot.rotation.y = p.steer;
      w.spinner.rotation.x = w.front ? -p.wheelSpinAngle : rearSpinAngle;
    }

    // Lights.
    const m = this.materials;
    this.braking = p.braking;
    const brakingOn = p.braking || (p.brake > 0.05 && p.vF > 0.3);
    m.brake.emissiveIntensity = damp(m.brake.emissiveIntensity, brakingOn ? 4.6 : 0.55, 22, dt);
    m.tail.emissiveIntensity = damp(m.tail.emissiveIntensity, (this.headlightsOn || this.nightFactor > 0.3) ? 1.7 : 0.5, 8, dt);
    m.reverse.emissiveIntensity = p.gearIndex === 0 ? 3.2 : 0.0;
    if (this.steeringWheel) this.steeringWheel.rotation.z = p.steer * 2.8;

    // Headlight pool follows the terrain slope under the beam (dt ≈ 0 = paused preview snap).
    if (this.headPool) {
      const snap = dt < 0.0005;
      this._poolOpacity = snap ? this._poolTarget : damp(this._poolOpacity, this._poolTarget, 14, dt);
      if (this._poolOpacity < 0.004) this._poolOpacity = 0;
      this.headPool.material.opacity = this._poolOpacity;
      this.headPool.visible = this._poolOpacity > 0;
      // Tilt the plane with the road and lift its centre so every point along
      // the beam stays ~6 cm above the ground (the car origin already sits on
      // the road surface, which is what the front-anchored line follows).
      const half = this._poolFront + this._poolLen * 0.5;
      this.headPool.rotation.x = -Math.PI / 2 + slopePitch;
      this.headPool.position.y = 0.06 + Math.sin(slopePitch) * half;
    }
  }

  dispose() {
    if (this.root.parent) this.root.parent.remove(this.root);
  }
}
