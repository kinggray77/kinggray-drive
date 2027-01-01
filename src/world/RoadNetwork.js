// Road splines, elevation profiles, surface queries and spatial index.
// Pure data + math (no rendering) so terrain, physics, audio, UI and tests
// all share exactly the same road model.

import { CatmullRomCurve3, Vector3 } from 'three';
import { rawHeight } from './HeightField.js';
import { ROAD_DEFS } from './WorldLayout.js';
import { WORLD, FORD, clamp, lerp, smoothstep, riverProximity, yawFromDirection, wrapAngle } from './Geo.js';

const CELL = 64;
const keyOf = (ix, iz) => ((ix + 512) << 12) | (iz + 512);

function smoothValues(values, radius, passes, closed) {
  const n = values.length;
  const out = new Float64Array(n);
  const sigma = Math.max(0.75, radius * 0.46);
  const kernel = new Float64Array(radius * 2 + 1);
  let ksum = 0;
  for (let k = -radius; k <= radius; k++) {
    const w = Math.exp(-(k * k) / (2 * sigma * sigma));
    kernel[k + radius] = w;
    ksum += w;
  }
  for (let k = 0; k < kernel.length; k++) kernel[k] /= ksum;
  let src = Float64Array.from(values);
  let dst = new Float64Array(n);
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        let j = i + k;
        if (closed) j = ((j % n) + n) % n;
        else j = clamp(j, 0, n - 1);
        acc += src[j] * kernel[k + radius];
      }
      dst[i] = acc;
    }
    const tmp = src;
    src = dst;
    dst = tmp;
  }
  return src;
}

// Enforce a drivable longitudinal grade using alternating pair projections.
// Interior points absorb the change; connector endpoints stay pinned to the
// roads they join. This prevents low-frequency terrain steps from becoming
// 30–40% virtual ramps after elevation smoothing.
function limitGradeProfile(y, pts, closed, maxGrade, fixedStart, fixedEnd) {
  const n = y.length;
  const pairCount = closed ? n : n - 1;
  const dist = new Float64Array(pairCount);
  for (let i = 0; i < pairCount; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    dist[i] = Math.hypot(b.x - a.x, b.z - a.z);
  }
  const project = (i, dir) => {
    const j = (i + 1) % n;
    const lim = maxGrade * dist[i];
    const d = y[j] - y[i];
    const ad = Math.abs(d);
    if (ad <= lim) return;
    const excess = (ad - lim);
    const s = d > 0 ? 1 : -1;
    const iFixed = i === 0 && fixedStart;
    const jFixed = j === n - 1 && fixedEnd;
    if (iFixed && jFixed) return;
    if (iFixed) y[j] -= s * excess;
    else if (jFixed) y[i] += s * excess;
    else {
      y[i] += s * excess * 0.5;
      y[j] -= s * excess * 0.5;
    }
  };
  for (let pass = 0; pass < 900; pass++) {
    let worst = 0;
    for (let i = 0; i < pairCount; i++) {
      const a = y[i];
      const b = y[(i + 1) % n];
      const over = Math.abs(b - a) - maxGrade * dist[i];
      if (over > worst) worst = over;
      project(i, 1);
    }
    for (let i = pairCount - 1; i >= 0; i--) {
      const a = y[i];
      const b = y[(i + 1) % n];
      const over = Math.abs(b - a) - maxGrade * dist[i];
      if (over > worst) worst = over;
      project(i, -1);
    }
    if (worst < 0.01) break;
  }
  return y;
}

function nearestSampleOnRoad(road, x, z) {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < road.samples.length; i++) {
    const p = road.samples[i];
    const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return { index: best, sample: road.samples[best], dist: Math.sqrt(bestD) };
}

export class RoadNetwork {
  constructor(defs = ROAD_DEFS) {
    this.defs = defs;
    this.roads = [];
    this.roadById = new Map();
    this.segments = [];
    this.grid = new Map();
    this._hit = {
      seg: null, t: 0, px: 0, pz: 0, y: 0, dist: 0, lateral: 0, s: 0,
    };
    for (const def of defs) this._buildRoad(def);
    this._buildSegmentIndex();
    this._computeStats();
  }

  _buildRoad(def) {
    const controls = def.points.map(([x, z]) => new Vector3(x, 0, z));

    // Snap connector ends to existing roads so junctions meet cleanly.
    let startY = null;
    let endY = null;
    if (def.snapStart) {
      const targetRoad = this.roadById.get(def.snapStart);
      const near = nearestSampleOnRoad(targetRoad, controls[0].x, controls[0].z);
      controls[0].set(near.sample.x, 0, near.sample.z);
      startY = near.sample.y;
    }
    if (def.snapEnd) {
      const targetRoad = this.roadById.get(def.snapEnd);
      const near = nearestSampleOnRoad(targetRoad, controls[controls.length - 1].x, controls[controls.length - 1].z);
      controls[controls.length - 1].set(near.sample.x, 0, near.sample.z);
      endY = near.sample.y;
    }

    const closed = !!def.closed;
    const curve = new CatmullRomCurve3(controls, closed, 'centripetal', 0.5);
    const totalLen = curve.getLength();
    const nSamples = Math.max(24, Math.round(totalLen / def.step));
    const rawPts = closed ? curve.getSpacedPoints(nSamples).slice(0, nSamples) : curve.getSpacedPoints(nSamples);
    const n = rawPts.length;

    // Sample raw terrain, lifting the river channel when a viaduct is configured.
    const rawY = new Float64Array(n);
    const bridgeW = new Float64Array(n);
    const fordW = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const x = rawPts[i].x;
      const z = rawPts[i].z;
      let y = rawHeight(x, z);
      if (def.bridgeHeight) {
        const prox = riverProximity(x, z);
        if (prox.active > 0.02) {
          const bw = prox.active * (1 - smoothstep(prox.halfWidth * 1.55, prox.halfWidth * 2.75, prox.dist));
          bridgeW[i] = bw;
          if (bw > 0.01) y = Math.max(y, WORLD.waterLevel + def.bridgeHeight * 0.86);
        }
      }
      if (def.kind === 'dirt') {
        const fdx = (x - FORD.x) / (FORD.rx * 1.35);
        const fdz = (z - FORD.z) / (FORD.rz * 1.35);
        fordW[i] = 1 - smoothstep(0.28, 1.0, Math.sqrt(fdx * fdx + fdz * fdz));
      }
      rawY[i] = y;
    }

    let smoothY = smoothValues(rawY, def.smoothRadius || 6, def.smoothPasses || 2, closed);

    // Endpoint elevation correction for connector roads.
    if (!closed && (startY !== null || endY !== null)) {
      const ds = startY !== null ? startY - smoothY[0] : 0;
      const de = endY !== null ? endY - smoothY[n - 1] : 0;
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        smoothY[i] += ds * (1 - t) + de * t;
      }
    }

    // Ford: cap the approach profile with a steady ≤8.5% ramp descending from
    // both banks to the lifted riverbed. This guarantees a shallow, visible
    // water crossing without sudden dips through the floodplain.
    if (def.kind === 'dirt') {
      let center = 0;
      let bestW = -1;
      for (let i = 0; i < n; i++) {
        if (fordW[i] > bestW) {
          bestW = fordW[i];
          center = i;
        }
      }
      const sArr = new Float64Array(n);
      for (let i = 1; i < n; i++) sArr[i] = sArr[i - 1] + Math.hypot(rawPts[i].x - rawPts[i - 1].x, rawPts[i].z - rawPts[i - 1].z);
      const bedY = rawY[center];
      const sC = sArr[center];
      for (let i = 0; i < n; i++) {
        const cap = bedY + 0.085 * Math.abs(sArr[i] - sC);
        if (smoothY[i] > cap) smoothY[i] = cap;
        if (smoothY[i] < bedY) smoothY[i] = bedY;
      }
    }

    // Enforce the configured maximum longitudinal grade.
    const fixedStart = !closed && startY !== null;
    const fixedEnd = !closed && endY !== null;
    if (def.maxGrade) {
      limitGradeProfile(smoothY, rawPts, closed, def.maxGrade, fixedStart, fixedEnd);
    }

    // Viaduct deck: guarantee clearance over the river while keeping smooth approaches.
    if (def.bridgeHeight) {
      for (let i = 0; i < n; i++) {
        if (bridgeW[i] > 0.001) {
          const floor = WORLD.waterLevel + def.bridgeHeight;
          smoothY[i] = lerp(smoothY[i], Math.max(smoothY[i], floor), smoothstep(0.02, 0.5, bridgeW[i]));
        }
      }
    }


    // Samples with tangents, right normals and arc-length.
    const samples = new Array(n);
    let s = 0;
    for (let i = 0; i < n; i++) {
      const prev = rawPts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
      const next = rawPts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
      const cur = rawPts[i];
      if (i > 0) s += Math.hypot(cur.x - rawPts[i - 1].x, cur.z - rawPts[i - 1].z);
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      samples[i] = {
        x: cur.x, z: cur.z, y: smoothY[i], s,
        tx, tz,
        rx: -tz, rz: tx, // right-hand side normal, heading north → east
        bridgeW: bridgeW[i],
        fordW: fordW[i],
        rawY: rawY[i],
        bridge: bridgeW[i] > 0.42,
      };
    }
    const length = closed ? s + Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z) : s;
    for (let i = 0; i < n; i++) samples[i].t = samples[i].s / Math.max(length, 1e-6);

    const road = {
      def,
      id: def.id,
      name: def.name,
      kind: def.kind,
      halfWidth: def.halfWidth,
      blendWidth: def.blendWidth,
      shoulderWidth: def.shoulderWidth || 0,
      closed,
      length,
      samples,
      bridgeStart: -1,
      bridgeEnd: -1,
      sampleCount: n,
    };
    let maxCut = 0;
    let maxGrade = 0;
    for (let i = 0; i < n; i++) {
      const p = samples[i];
      maxCut = Math.max(maxCut, Math.abs(p.y - p.rawY));
      if (i > 0) {
        const ds = Math.hypot(p.x - samples[i - 1].x, p.z - samples[i - 1].z);
        if (ds > 1e-3) maxGrade = Math.max(maxGrade, Math.abs(p.y - samples[i - 1].y) / ds);
      }
      if (p.bridge && road.bridgeStart < 0) road.bridgeStart = i;
      if (p.bridge) road.bridgeEnd = i;
    }
    road.maxCutFill = maxCut;
    road.maxGrade = maxGrade;

    // Segments.
    const segCount = closed ? n : n - 1;
    road.segments = [];
    for (let i = 0; i < segCount; i++) {
      const a = samples[i];
      const b = samples[(i + 1) % n];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) continue;
      const ux = dx / len;
      const uz = dz / len;
      // Average right-normal of both samples for stable ribbon widths.
      let rx = (a.rx + b.rx) * 0.5;
      let rz = (a.rz + b.rz) * 0.5;
      const rl = Math.hypot(rx, rz) || 1;
      rx /= rl;
      rz /= rl;
      const bridge = a.bridge && b.bridge;
      const ford = (a.fordW + b.fordW) * 0.5 > 0.28;
      let surface = def.surface;
      if (def.kind === 'dirt' && ford) surface = 'water';
      if (bridge) surface = 'asphalt';
      const seg = {
        index: this.segments.length,
        roadIndex: -1,
        roadId: def.id,
        i,
        ax: a.x, az: a.z, ay: a.y,
        bx: b.x, bz: b.z, by: b.y,
        dx, dz, len, len2: len * len, ux, uz,
        rx, rz,
        yaw: yawFromDirection(dx, dz),
        s0: a.s, s1: a.s + len,
        halfWidth: def.halfWidth,
        blendWidth: def.blendWidth,
        surface,
        bridge,
        ford,
        priority: def.priority || 1,
        kind: def.kind,
        road,
      };
      road.segments.push(seg);
      this.segments.push(seg);
    }

    road.roadIndex = this.roads.length;
    for (const seg of road.segments) seg.roadIndex = road.roadIndex;
    this.roads.push(road);
    this.roadById.set(road.id, road);
  }

  _buildSegmentIndex() {
    for (const seg of this.segments) {
      const margin = seg.blendWidth + 2.5;
      const minX = Math.floor((Math.min(seg.ax, seg.bx) - margin) / CELL);
      const maxX = Math.floor((Math.max(seg.ax, seg.bx) + margin) / CELL);
      const minZ = Math.floor((Math.min(seg.az, seg.bz) - margin) / CELL);
      const maxZ = Math.floor((Math.max(seg.az, seg.bz) + margin) / CELL);
      for (let ix = minX; ix <= maxX; ix++) {
        for (let iz = minZ; iz <= maxZ; iz++) {
          const k = keyOf(ix, iz);
          let arr = this.grid.get(k);
          if (!arr) {
            arr = [];
            this.grid.set(k, arr);
          }
          arr.push(seg);
        }
      }
    }
  }

  _computeStats() {
    this.stats = {
      roads: this.roads.length,
      segments: this.segments.length,
      totalLength: this.roads.reduce((a, r) => a + r.length, 0),
    };
  }

  // Nearest road segment to (x,z). Uses the segment grid; for long-range queries
  // pass { scan: true } to scan every segment.
  nearestRoad(x, z, opts = null) {
    const maxDist = opts && opts.maxDist !== undefined ? opts.maxDist : Infinity;
    const filter = opts ? opts.filter : null;
    let best = null;
    let bestD2 = maxDist === Infinity ? Infinity : maxDist * maxDist;
    const consider = (seg) => {
      if (filter && !filter(seg)) return;
      const px = x - seg.ax;
      const pz = z - seg.az;
      let t = (px * seg.dx + pz * seg.dz) / seg.len2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const cx = seg.ax + seg.dx * t;
      const cz = seg.az + seg.dz * t;
      const ddx = x - cx;
      const ddz = z - cz;
      const d2 = ddx * ddx + ddz * ddz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = { seg, t, px: cx, pz: cz };
      }
    };
    if (opts && opts.scan) {
      for (let i = 0; i < this.segments.length; i++) consider(this.segments[i]);
    } else {
      const ix = Math.floor(x / CELL);
      const iz = Math.floor(z / CELL);
      const arr = this.grid.get(keyOf(ix, iz));
      if (!arr) return null;
      for (let i = 0; i < arr.length; i++) consider(arr[i]);
    }
    if (!best) return null;
    const seg = best.seg;
    const y = seg.ay + (seg.by - seg.ay) * best.t;
    const lateral = (x - best.px) * seg.rx + (z - best.pz) * seg.rz;
    const hit = this._hit;
    hit.seg = seg;
    hit.t = best.t;
    hit.px = best.px;
    hit.pz = best.pz;
    hit.y = y;
    hit.dist = Math.sqrt(bestD2);
    hit.lateral = lateral;
    hit.s = seg.s0 + seg.len * best.t;
    return hit;
  }

  // Copy a road hit into a fresh object (needed when callers retain the result).
  nearestRoadCopy(x, z, opts = null) {
    const h = this.nearestRoad(x, z, opts);
    if (!h) return null;
    return { seg: h.seg, t: h.t, px: h.px, pz: h.pz, y: h.y, dist: h.dist, lateral: h.lateral, s: h.s };
  }

  nearestSampleOn(x, z, roadId) {
    const road = this.roadById.get(roadId);
    return nearestSampleOnRoad(road, x, z);
  }

  getPoseOnRoad(roadId, s) {
    const road = this.roadById.get(roadId);
    const n = road.sampleCount;
    let target = s;
    if (road.closed) target = ((s % road.length) + road.length) % road.length;
    else target = clamp(s, 0, road.length);
    // binary search by arc-length
    let lo = 0;
    let hi = n - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (road.samples[mid].s <= target) lo = mid;
      else hi = mid;
    }
    const a = road.samples[lo];
    let b = road.samples[lo + 1];
    let endS;
    if (!b) {
      b = a;
      endS = road.length;
    } else {
      endS = b.s;
    }
    const segLen = Math.max(1e-6, endS - a.s);
    const t = clamp((target - a.s) / segLen, 0, 1);
    const x = lerp(a.x, b.x, t);
    const z = lerp(a.z, b.z, t);
    const y = lerp(a.y, b.y, t);
    return { x, z, y, yaw: yawFromDirection(b.x - a.x || a.tx, b.z - a.z || a.tz), s: target, road };
  }

  getStartPose() {
    const near = nearestSampleOnRoad(this.roadById.get('kingsway'), WORLD.startPoint.x, WORLD.startPoint.z);
    const road = this.roadById.get('kingsway');
    const i = near.index;
    const a = road.samples[i];
    const b = road.samples[(i + 1) % road.sampleCount];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    // Sit in the right-hand lane. Looking north (-Z), right is +X = right normal.
    const laneOffset = 2.15;
    return {
      x: a.x + a.rx * laneOffset,
      z: a.z + a.rz * laneOffset,
      y: a.y,
      yaw: yawFromDirection(dx, dz),
      roadId: 'kingsway',
      s: a.s,
    };
  }

  // Reset pose: nearest paved/runnable road sample in the direction of travel
  // closest to the car's current heading. Scans all samples (only called on reset).
  findResetPose(x, z, currentYaw = null) {
    let best = null;
    let bestScore = Infinity;
    for (const road of this.roads) {
      const n = road.sampleCount;
      for (let i = 0; i < n; i++) {
        const a = road.samples[i];
        const b = road.samples[road.closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d2 = (a.x - x) * (a.x - x) + (a.z - z) * (a.z - z);
        let penalty = 0;
        const yaw = yawFromDirection(dx, dz);
        if (currentYaw !== null) {
          const opp = Math.abs(wrapAngle(yaw - currentYaw)) > Math.PI * 0.5;
          penalty = opp ? 30 : 0;
        }
        const score = d2 + penalty * penalty;
        if (score < bestScore) {
          bestScore = score;
          best = { road, i, x: a.x, z: a.z, y: a.y, yaw, dx, dz, a };
        }
      }
    }
    if (!best) return this.getStartPose();
    // Keep the car on the right-hand lane of wider roads.
    const road = best.road;
    const lane = road.halfWidth > 4 ? 2.15 : road.halfWidth > 3 ? 1.5 : 0;
    return {
      x: best.x + best.a.rx * lane,
      z: best.z + best.a.rz * lane,
      y: best.y,
      yaw: best.yaw,
      roadId: road.id,
      s: best.a.s,
    };
  }

  // Minimal distance to any road ribbon edge (used by scatter exclusion).
  distanceToRoad(x, z, margin = 0) {
    const h = this.nearestRoad(x, z);
    if (!h) return Infinity;
    return Math.max(0, h.dist - h.seg.halfWidth - margin);
  }
}
