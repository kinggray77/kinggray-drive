// Deterministic vehicle-handling test bench (Node, no browser).
// Usage: node scripts/test-physics.mjs
import { VehiclePhysics } from '../src/vehicle/VehiclePhysics.js';
import { SURFACES } from '../src/world/Surfaces.js';

const DT = 1 / 120;

function makeSampler(surfaceKey = 'asphalt') {
  const info = SURFACES[surfaceKey];
  return {
    sampleGround(x, z, out = {}) {
      out.y = 0; out.surface = surfaceKey; out.surfaceInfo = info;
      out.onRoad = surfaceKey === 'asphalt' || surfaceKey === 'gravel';
      out.onBridge = false; out.inWater = surfaceKey === 'water';
      out.roadId = out.onRoad ? 'test' : null; out.roadName = out.onRoad ? 'Test Road' : null;
      return out;
    },
    heightAt() { return 0; },
  };
}

function run(phys, seconds, inputFn, onStep) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    const t = i * DT;
    phys.step(DT, inputFn(t, phys), null);
    if (onStep) onStep(t, phys);
  }
}

function fmt(v, d = 2) { return Number(v).toFixed(d); }

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(34)} ${detail}`);
}

// --- 1. Straight-line acceleration / top speed ------------------------------
{
  const p = new VehiclePhysics(makeSampler('asphalt'));
  let t100 = null, t200 = null, top = 0, shiftCount = 0, lastGear = 1;
  let g100 = null, g200 = null;
  run(p, 45, () => ({ throttle: 1, brake: 0, steer: 0, handbrake: false }), (t) => {
    if (t100 === null && p.speedKmh >= 100) { t100 = t; g100 = p.gearLabel; }
    if (t200 === null && p.speedKmh >= 200) { t200 = t; g200 = p.gearLabel; }
    if (p.gearIndex !== lastGear) { shiftCount++; lastGear = p.gearIndex; }
    top = Math.max(top, p.speedKmh);
  });
  check('0-100 km/h', t100 !== null && t100 > 3 && t100 < 7.5, `${fmt(t100)} s (gear ${g100})`);
  check('0-200 km/h', t200 !== null && t200 > 10 && t200 < 24, `${fmt(t200)} s (gear ${g200})`);
  check('top speed 45s', top > 250 && top < 330, `${fmt(top, 1)} km/h, shifts=${shiftCount}, gear=${p.gearLabel}, rpm=${fmt(p.rpm, 0)}`);
}

// --- 2. Braking 100-0 ---------------------------------------------------------
{
  const p = new VehiclePhysics(makeSampler('asphalt'));
  run(p, 12, (t, q) => ({ throttle: q.speedKmh < 100 ? 1 : 0, brake: q.speedKmh >= 100 ? 1 : 0, steer: 0, handbrake: false }));
  // Continue until 100 reached then brake.
  let reached100 = p.speedKmh >= 100;
  if (!reached100) { console.log('  (warmup under 100, continuing)'); }
  const start = { x: p.x, z: p.z };
  let tStop = null;
  run(p, 4, (t, q) => ({ throttle: 0, brake: 1, steer: 0, handbrake: false }), (t, q) => {
    if (tStop === null && Math.abs(q.vF) < 0.3) tStop = t;
  });
  const dist = Math.hypot(p.x - start.x, p.z - start.z);
  // Keep holding the brake at rest: the car must stay put, not creep into reverse.
  run(p, 2.5, () => ({ throttle: 0, brake: 1, steer: 0, handbrake: false }));
  check('100-0 braking', tStop !== null && dist > 32 && dist < 50, `${fmt(dist, 1)} m, ${fmt(tStop)} s`);
  check('  brake hold at rest', Math.abs(p.vF) < 0.05 && p.gearLabel !== 'R', `vF=${fmt(p.vF)} gear=${p.gearLabel}`);
}

// --- 3. High-speed straight-line stability -----------------------------------
{
  const p = new VehiclePhysics(makeSampler('asphalt'));
  run(p, 16, () => ({ throttle: 1, brake: 0, steer: 0, handbrake: false }));
  const yaw0 = p.yaw, vLat0 = p.vLat;
  run(p, 3, () => ({ throttle: 0.3, brake: 0, steer: 0, handbrake: false }));
  check('straight-line stability', Math.abs(p.yaw - yaw0) < 0.02 && Math.abs(p.vLat) < 0.6, `dYaw=${fmt(p.yaw - yaw0, 4)} rad, vLat=${fmt(p.vLat, 3)} m/s, kmh=${fmt(p.speedKmh, 1)}`);
}

// --- 4. Cornering grip at 70 km/h (half steer) -------------------------------
{
  const p = new VehiclePhysics(makeSampler('asphalt'));
  run(p, 20, (t, q) => ({ throttle: q.speedKmh < 72 ? 0.75 : 0, brake: 0, steer: 0, handbrake: false }));
  const v0 = p.speedKmh;
  let maxAy = 0, maxBeta = 0, maxYawRate = 0, minKmh = 999;
  // Hold a constant 0.45 steer, modulate throttle to hold ~65 km/h.
  run(p, 4, (t, q) => ({ throttle: q.speedKmh < 65 ? 0.6 : 0.1, brake: 0, steer: 0.45, handbrake: false }), (t, q) => {
    const beta = Math.atan2(q.vLat, Math.max(0.1, Math.abs(q.vF)));
    maxBeta = Math.max(maxBeta, Math.abs(beta));
    maxAy = Math.max(maxAy, Math.abs(q.aySmooth));
    maxYawRate = Math.max(maxYawRate, Math.abs(q.yawRate));
    minKmh = Math.min(minKmh, q.speedKmh);
  });
  const betaDeg = maxBeta * 180 / Math.PI;
  check('70 km/h half-steer corner', maxBeta < 0.22 && maxAy > 4.5 && minKmh > 38, `entry ${fmt(v0, 1)} km/h, max beta ${fmt(betaDeg, 1)}°, max ay ${fmt(maxAy, 1)} m/s², max yawRate ${fmt(maxYawRate, 2)}, min ${fmt(minKmh, 1)} km/h`);
  check('  no spin-out (beta < 14°)', betaDeg < 14, `peak body slip ${fmt(betaDeg, 1)}°`);
}

// --- 5. Full-lock cornering at 90 km/h -----------------------------------------
{
  const p = new VehiclePhysics(makeSampler('asphalt'));
  run(p, 22, (t, q) => ({ throttle: q.speedKmh < 92 ? 1 : 0, brake: 0, steer: 0, handbrake: false }));
  let maxBeta = 0, endKmh = 0, minKmh = 999;
  run(p, 2.5, (t, q) => ({ throttle: q.speedKmh < 60 ? 0.5 : 0.15, brake: 0, steer: 1, handbrake: false }), (t, q) => {
    const beta = Math.atan2(q.vLat, Math.max(0.1, Math.abs(q.vF)));
    maxBeta = Math.max(maxBeta, Math.abs(beta));
    endKmh = q.speedKmh; minKmh = Math.min(minKmh, q.speedKmh);
  });
  const betaDeg = maxBeta * 180 / Math.PI;
  check('90 km/h full-lock turn', maxBeta < 0.5 && minKmh > 35, `max beta ${fmt(betaDeg, 1)}°, end ${fmt(endKmh, 1)} km/h, min ${fmt(minKmh, 1)} km/h`);
}

// --- 6. Slalom stability at 90 km/h -------------------------------------------
{
  const p = new VehiclePhysics(makeSampler('asphalt'));
  run(p, 22, (t, q) => ({ throttle: q.speedKmh < 90 ? 1 : 0, brake: 0, steer: 0, handbrake: false }));
  let maxBeta = 0;
  run(p, 6, (t, q) => {
    const steer = Math.sin(t * 2.2) > 0 ? 0.32 : -0.32;
    return { throttle: q.speedKmh < 88 ? 0.4 : 0.08, brake: 0, steer, handbrake: false };
  }, (t, q) => {
    maxBeta = Math.max(maxBeta, Math.abs(Math.atan2(q.vLat, Math.max(0.1, Math.abs(q.vF)))));
  });
  check('90 km/h slalom', maxBeta < 0.2, `max beta ${fmt(maxBeta * 180 / Math.PI, 1)}°, kmh=${fmt(p.speedKmh, 1)}, yaw=${fmt(p.yaw, 2)}`);
}

// --- 7. Handbrake drift ---------------------------------------------------------
{
  const p = new VehiclePhysics(makeSampler('asphalt'));
  run(p, 20, (t, q) => ({ throttle: q.speedKmh < 75 ? 0.9 : 0, brake: 0, steer: 0, handbrake: false }));
  const yaw0 = p.yaw;
  let maxBeta = 0, peakYawRate = 0;
  run(p, 0.6, (t, q) => ({ throttle: 0, brake: 0, steer: 0.7, handbrake: true }), (t, q) => {
    maxBeta = Math.max(maxBeta, Math.abs(Math.atan2(q.vLat, Math.max(0.1, Math.abs(q.vF)))));
    peakYawRate = Math.max(peakYawRate, Math.abs(q.yawRate));
  });
  const yawMid = p.yaw, kmhMid = p.speedKmh, betaMid = Math.atan2(p.vLat, Math.max(0.1, Math.abs(p.vF))) * 180 / Math.PI;
  // Release handbrake, keep light throttle, countersteer and ease the slide straight.
  run(p, 2.5, (t, q) => ({ throttle: 0.35, brake: 0, steer: -0.3, handbrake: false }), (t, q) => {
    maxBeta = Math.max(maxBeta, Math.abs(Math.atan2(q.vLat, Math.max(0.1, Math.abs(q.vF)))));
  });
  check('handbrake initiates drift', Math.abs(yawMid - yaw0) > 0.35 && Math.abs(betaMid) > 6, `yaw ${fmt(yawMid - yaw0, 2)} rad, beta ${fmt(betaMid, 1)}°, yawRate peak ${fmt(peakYawRate, 2)}, kmh ${fmt(kmhMid, 0)}`);
  check('recover after drift', Math.abs(Math.atan2(p.vLat, Math.max(0.1, Math.abs(p.vF)))) < 0.25 && p.speedKmh > 25, `beta now ${fmt(Math.atan2(p.vLat, Math.max(0.1, Math.abs(p.vF))) * 180 / Math.PI, 1)}°, kmh ${fmt(p.speedKmh, 0)}`);
}

// --- 8. Reverse -------------------------------------------------------------------
{
  const p = new VehiclePhysics(makeSampler('asphalt'));
  run(p, 3, () => ({ throttle: 0, brake: 1, steer: 0, handbrake: false }));
  const revV = p.vF, gear = p.gearLabel;
  run(p, 2, () => ({ throttle: 1, brake: 0, steer: 0, handbrake: false }));
  check('reverse engage + exit', gear === 'R' && revV < -3 && p.vF > 1 && p.gearIndex === 1, `reverse vF ${fmt(revV, 1)} m/s (${gear}); forward again vF=${fmt(p.vF, 1)} gear=${p.gearLabel}`);
}

// --- 9. Surfaces --------------------------------------------------------------------
for (const key of ['gravel', 'grass', 'mud', 'water']) {
  const p = new VehiclePhysics(makeSampler(key));
  let t100 = null;
  run(p, 25, () => ({ throttle: 1, brake: 0, steer: 0, handbrake: false }), (t, q) => {
    if (t100 === null && q.speedKmh >= 100) t100 = t;
  });
  console.log(`INFO  surface ${key.padEnd(8)} 0-100 ${t100 === null ? '>25' : fmt(t100)} s, top ${fmt(p.speedKmh, 0)} km/h @25s, wheelSpin=${fmt(p.wheelSlipRear, 2)}`);
}

// --- 10. Real road test on Kingsway Loop (steering controller follows centerline) ---
{
  const { RoadNetwork } = await import('../src/world/RoadNetwork.js');
  const { TerrainSampler } = await import('../src/world/TerrainSampler.js');
  const net = new RoadNetwork();
  const sampler = new TerrainSampler(net);
  const pose = net.getStartPose();
  const road = net.roadById.get('kingsway');
  const p = new VehiclePhysics(sampler, pose);
  // Nearest-sample follower.
  const samples = road.samples;
  function nearest(x, z, hint) {
    let bi = hint, bd = Infinity;
    for (let k = -25; k <= 60; k++) {
      const i = (hint + k + samples.length) % samples.length;
      const s = samples[i];
      const d = (s.x - x) ** 2 + (s.z - z) ** 2;
      if (d < bd) { bd = d; bi = i; }
    }
    return bi;
  }
  let hint = 0, bestD = Infinity;
  for (let i = 0; i < samples.length; i++) {
    const d = (samples[i].x - pose.x) ** 2 + (samples[i].z - pose.z) ** 2;
    if (d < bestD) { bestD = d; hint = i; }
  }
  let maxOff = 0, offRoadT = 0, maxKmh = 0, collisions = 0, maxLat = 0;
  const colliders = null;
  run(p, 38, (t, q) => {
    hint = nearest(q.x, q.z, hint);
    const s = samples[hint], sn = samples[(hint + 2) % samples.length];
    const tx = sn.x - s.x, tz = sn.z - s.z, tl = Math.hypot(tx, tz) || 1;
    const fx = -Math.sin(q.yaw), fz = -Math.cos(q.yaw);
    const lx = -Math.cos(q.yaw), lz = Math.sin(q.yaw);
    const headingErr = Math.atan2(tx * lx + tz * lz, tx * fx + tz * fz); // + = target to left
    const offLeft = (s.x - q.x) * lx + (s.z - q.z) * lz;
    const steer = Math.max(-1, Math.min(1, headingErr * 2.6 + offLeft * 0.085));
    const kmh = q.speedKmh;
    const targetKmh = 105;
    const throttle = kmh < targetKmh ? Math.min(1, (targetKmh - kmh) / 14 + 0.25) : 0;
    const brake = kmh > targetKmh + 8 ? 0.6 : 0;
    return { throttle, brake, steer, handbrake: false };
  }, (t, q) => {
    maxKmh = Math.max(maxKmh, q.speedKmh);
    const d = Math.hypot(q.x - samples[hint].x, q.z - samples[hint].z);
    if (d > maxOff) maxOff = d;
    if (!q.onRoad) offRoadT += DT;
    if (q.collisionEvent) { collisions++; q.collisionEvent = null; }
    maxLat = Math.max(maxLat, Math.abs(q.vLat));
  });
  check('Kingsway lap (38 s @~105)', offRoadT < 1.0 && collisions === 0, `maxKmh ${fmt(maxKmh, 0)}, timeOffRoad ${fmt(offRoadT, 2)} s, maxOffset ${fmt(maxOff, 1)} m, colliders=${collisions}, max |vLat| ${fmt(maxLat, 1)}, end surface=${p.surface}`);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length) { console.log('Failed:', failed.map((f) => f.name).join(', ')); process.exitCode = 1; }
