// Force-based rear-wheel-drive sports car physics.
// Bicycle model with Pacejka-style lateral tyre forces, friction-circle load
// sensitivity, longitudinal load transfer, automatic 7-speed gearbox, handbrake
// drifting, surface-dependent grip and collisions against the world.
//
// Body frame: forward +x, left +y, yaw positive = left (CCW seen from above).
// World frame: +X east, +Z south, yaw = rotation.y (forward = (-sin yaw, -cos yaw)).

import { clamp, lerp, smoothstep, damp } from '../world/Geo.js';
import { SURFACES } from '../world/Surfaces.js';

const G = 9.81;
const MASS = 1420;
const A = 1.31;        // CG → front axle (m)
const B = 1.39;        // CG → rear axle (m)
const L = A + B;       // wheelbase
const TRACK = 1.64;
const WHEEL_R = 0.35;
const CG_H = 0.46;
const IZ = 2350;       // yaw inertia kg·m²
const FINAL_DRIVE = 4.1;
const GEAR_RATIOS = [-3.2, 3.36, 2.14, 1.54, 1.2, 0.97, 0.81, 0.68];
const REVERSE = 0;
const IDLE_RPM = 950;
const REDLINE = 7800;
const SHIFT_UP_RPM = 7050;
const SHIFT_DOWN_RPM = 3050;
const DRIVE_EFF = 0.88;
const BRAKE_MAX = 20500;      // N at full pedal
const BRAKE_BIAS_F = 0.62;
const DRAG_C = 0.44;          // 0.5*rho*Cd*A
const DOWNFORCE_C = 0.62;     // N per (m/s)^2
const PACEJKA_B = 10.2;
const PACEJKA_C = 1.5;
const PACEJKA_E = 0.32;
// Stability assist (brake-vectoring style ESC). Keeps limit cornering and power
// oversteer catchable; dialled out while the handbrake is held so drifts stay open.
const ESC_YAW_GAIN = 3.4;       // extra yaw acceleration per rad/s of yaw-rate error
const ESC_MAX_TORQUE = 3300;    // N·m
const ESC_BETA_LIMIT = 0.13;    // rad (~7.5°) before the reference yaw rate is pulled back

const TORQUE_POINTS = [
  [900, 300], [1500, 395], [2500, 475], [3600, 535], [4600, 560],
  [5600, 548], [6600, 498], [7600, 415], [8200, 300],
];

export function torqueAt(rpm) {
  if (rpm <= TORQUE_POINTS[0][0]) return TORQUE_POINTS[0][1];
  for (let i = 1; i < TORQUE_POINTS.length; i++) {
    const [r1, t1] = TORQUE_POINTS[i];
    if (rpm <= r1) {
      const [r0, t0] = TORQUE_POINTS[i - 1];
      return t0 + (t1 - t0) * ((rpm - r0) / (r1 - r0));
    }
  }
  return TORQUE_POINTS[TORQUE_POINTS.length - 1][1];
}

function pacejka(alpha, D) {
  const x = PACEJKA_B * alpha;
  const y = Math.sin(PACEJKA_C * Math.atan(x - PACEJKA_E * (x - Math.atan(x))));
  return D * y;
}

const SURF_ASPHALT = SURFACES.asphalt;

export class VehiclePhysics {
  constructor(sampler, opts = {}) {
    this.sampler = sampler;
    this.mass = MASS;
    this.wheelBase = L;
    this.track = TRACK;
    this.wheelRadius = WHEEL_R;
    // Scratch objects must exist before reset() samples the ground around the car.
    this._g = [ {}, {}, {}, {} ];
    this._gc = {};
    this._tmpGround = {};
    this._fwd = { x: 0, z: 0 };
    this._left = { x: 0, z: 0 };
    this._wheelHeights = { fl: 0, fr: 0, rl: 0, rr: 0 };
    this._gears = [];
    this.collisionEvent = null; // { speed, x, z } set on impact, consumed by FX
    this.shiftEvent = 0;        // >0 after a gear change for audio/FX
    this.wetness = 0;
    this.reset(opts.x || 0, opts.z || 0, opts.y || 0, opts.yaw || 0);
  }

  reset(x, z, y, yaw = 0) {
    this.x = x; this.z = z; this.y = y; this.yaw = yaw;
    this.vF = 0; this.vLat = 0;      // body-frame velocity
    this.yawRate = 0;
    this.steer = 0;                  // front wheel angle (rad, + = left)
    this.gearIndex = 1;
    this.rpm = IDLE_RPM;
    this.shiftTimer = 0;
    this.reverseHold = 0;
    this._needBrakeRelease = false;
    this._brakeForward = false;
    this._handbrakeOff = 1;
    this.escActive = 0;
    this.tcActive = 0;
    this.throttle = 0;
    this.brake = 0;
    this.handbrake = false;
    this.engineTorque = 0;
    this.driveForce = 0;
    this.ax = 0; this.ay = 0;       // body accelerations (m/s²)
    this.axSmooth = 0; this.aySmooth = 0;
    this.wheelSlipRear = 0;         // 0..>1 wheelspin / lock intensity
    this.wheelSlipFront = 0;
    this.lateralSlipRear = 0;
    this.lateralSlipFront = 0;
    this.speed = 0;
    this.speedKmh = 0;
    this.speedMph = 0;
    this.rpmNorm = 0.12;
    this.surface = 'asphalt';
    this.surfaceInfo = SURF_ASPHALT;
    this.onRoad = true;
    this.onBridge = false;
    this.inWater = false;
    this.roadId = null;
    this.roadName = null;
    this.location = 'Kingsway Loop';
    this.collisionTimer = 0;
    this.airTime = 0;
    this.braking = false;
    this.wheelSpinAngle = 0;
    this.gripF = 1; this.gripR = 1;
    this.pitchSlope = 0; this.rollSlope = 0;
    this.hFL = y; this.hFR = y; this.hRL = y; this.hRR = y;
    this._updateForward();
    this._sampleAll();
    this.y = this._groundY;
    this.ax = 0; this.ay = 0;
  }

  _updateForward() {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    // forward = (-sin, -cos), left = (-cos, sin) in (x,z)
    this._fwd.x = -s; this._fwd.z = -c;
    this._left.x = -c; this._left.z = s;
  }

  _wheelPoint(offsetFwd, offsetLeft) {
    return {
      x: this.x + this._fwd.x * offsetFwd + this._left.x * offsetLeft,
      z: this.z + this._fwd.z * offsetFwd + this._left.z * offsetLeft,
    };
  }

  _sampleWheel(out, offsetFwd, offsetLeft) {
    const p = this._wheelPoint(offsetFwd, offsetLeft);
    return this.sampler.sampleGround(p.x, p.z, out);
  }

  _sampleAll() {
    const halfT = TRACK * 0.5;
    const g = this._g;
    this._sampleWheel(g[0], A, halfT);    // FL
    this._sampleWheel(g[1], A, -halfT);   // FR
    this._sampleWheel(g[2], -B, halfT);   // RL
    this._sampleWheel(g[3], -B, -halfT);  // RR
    this.sampler.sampleGround(this.x, this.z, this._gc);
    this.hFL = g[0].y; this.hFR = g[1].y; this.hRL = g[2].y; this.hRR = g[3].y;
    this._groundY = (this.hFL + this.hFR + this.hRL + this.hRR) * 0.25;
    // Pitch: nose up positive. Roll: left side up positive.
    this.pitchSlope = (this.hFL + this.hFR - this.hRL - this.hRR) / (2 * L);
    this.rollSlope = (this.hFL + this.hRL - this.hFR - this.hRR) / (2 * TRACK);
    // Chosen surface: prefer drive wheels, fall back to center sample.
    const rear = (g[2].onRoad || g[3].onRoad) ? (g[2].onRoad ? g[2] : g[3]) : null;
    const src = (this._gc.onRoad || this._gc.inWater) ? this._gc : rear || this._gc;
    this.surface = src.surface;
    this.surfaceInfo = src.surfaceInfo || SURF_ASPHALT;
    this.onRoad = !!(this._gc.onRoad || rear);
    this.onBridge = !!(this._gc.onBridge || g[2].onBridge || g[3].onBridge);
    this.inWater = src.surface === 'water' || this._gc.inWater;
    this.roadId = this._gc.roadId;
    this.roadName = this._gc.roadName;
    // Per-axle grip from the wheels actually touching each surface.
    this.gripF = (g[0].surfaceInfo.grip + g[1].surfaceInfo.grip) * 0.5;
    this.gripR = (g[2].surfaceInfo.grip + g[3].surfaceInfo.grip) * 0.5;
    const rollF = (g[0].surfaceInfo.roll + g[1].surfaceInfo.roll) * 0.5;
    const rollR = (g[2].surfaceInfo.roll + g[3].surfaceInfo.roll) * 0.5;
    this._rollCoeff = (rollF + rollR) * 0.5;
    this._waterF = g[0].inWater || g[1].inWater || g[2].inWater || g[3].inWater || this._gc.inWater;
  }

  _resolveCollisions(colliders) {
    if (!colliders || colliders.length === 0) return;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const fwdx = -s, fwdz = -c, leftx = -c, leftz = s;
    let wx = fwdx * this.vF + leftx * this.vLat;
    let wz = fwdz * this.vF + leftz * this.vLat;
    const carY = this.y;
    const circles = [1.22, 0, -1.22];
    const carR = 0.98;
    let hitImpact = 0, hitX = 0, hitZ = 0;
    for (let ci = 0; ci < circles.length; ci++) {
      const off = circles[ci];
      const cx = this.x + fwdx * off, cz = this.z + fwdz * off;
      for (let k = 0; k < colliders.length; k++) {
        const col = colliders[k];
        let nx = 0, nz = 0, pen = 0, valid = false;
        if (col.type === 'circle') {
          if (carY > col.top || carY + 1.4 < col.y) continue;
          const dx = cx - col.x, dz = cz - col.z;
          const rsum = carR * 0.85 + col.r;
          const d2 = dx * dx + dz * dz;
          if (d2 < rsum * rsum) {
            const d = Math.sqrt(d2) || 0.001;
            nx = dx / d; nz = dz / d; pen = rsum - d; valid = true;
          }
        } else if (col.type === 'obb') {
          if (carY > col.y + col.height + 0.2 || carY + 1.6 < col.y) continue;
          const cs = Math.cos(col.yaw), sn = Math.sin(col.yaw);
          // World → local (rotation by -yaw about Y): x' = cos*x - sin*z ... for Three.js
          // rotation.y: local x axis = (cos, 0, -sin), local z axis = (sin, 0, cos).
          const dx = cx - col.x, dz = cz - col.z;
          const lx = dx * cs - dz * sn;
          const lz = dx * sn + dz * cs;
          const qx = clamp(lx, -col.hx, col.hx);
          const qz = clamp(lz, -col.hz, col.hz);
          let ddx = lx - qx, ddz = lz - qz;
          let d = Math.hypot(ddx, ddz);
          const rr = carR;
          if (d < rr) {
            if (d > 1e-4) {
              const lnx = ddx / d, lnz = ddz / d;
              nx = lnx * cs + lnz * sn;
              nz = -lnx * sn + lnz * cs;
              pen = rr - d;
            } else {
              // Circle centre inside the box: push out along the shallowest axis.
              const px = col.hx - Math.abs(lx), pz = col.hz - Math.abs(lz);
              if (px < pz) {
                const lxN = lx >= 0 ? 1 : -1;
                nx = lxN * cs; nz = -lxN * sn; pen = px + rr;
              } else {
                const lzN = lz >= 0 ? 1 : -1;
                nx = lzN * sn; nz = lzN * cs; pen = pz + rr;
              }
            }
            valid = true;
          }
        } else if (col.type === 'seg') {
          if (carY > Math.max(col.ay, col.by) + (col.top || 1.0)) continue;
          const ex = col.bx - col.ax, ez = col.bz - col.az;
          const el2 = ex * ex + ez * ez || 1e-6;
          let t = ((cx - col.ax) * ex + (cz - col.az) * ez) / el2;
          t = clamp(t, 0, 1);
          const px = col.ax + ex * t, pz = col.az + ez * t;
          const dx = cx - px, dz = cz - pz;
          const rsum = carR * 0.9 + col.radius;
          const d2 = dx * dx + dz * dz;
          if (d2 < rsum * rsum) {
            const d = Math.sqrt(d2) || 0.001;
            nx = dx / d; nz = dz / d; pen = rsum - d; valid = true;
          }
        }
        if (!valid) continue;
        const bounce = col.bounce !== undefined ? col.bounce : 0.22;
        // Positional correction (split between both bodies conceptually; static walls win).
        this.x += nx * pen;
        this.z += nz * pen;
        const vn = wx * nx + wz * nz;
        if (vn < 0) {
          const j = -(1 + bounce) * vn;
          wx += nx * j;
          wz += nz * j;
          // Yaw impulse from the contact point (relative to centre circle offset).
          const rx = leftx * 0 + fwdx * off + nx * (carR * 0.9);
          const rz = fwdz * off + nz * (carR * 0.9);
          const Jx = nx * j * MASS, Jz = nz * j * MASS;
          const torque = (rz * Jx - rx * Jz) / IZ;
          this.yawRate += clamp(torque, -3.5, 3.5) * 0.65;
          // Scrub tangential velocity a little.
          wx *= 0.955; wz *= 0.955;
          const impact = -vn;
          if (impact > hitImpact) { hitImpact = impact; hitX = pxPos(cx, nx); hitZ = pzPos(cz, nz); }
        }
      }
    }
    // World boundary (soft circular fence at the edge of the playable valley).
    const R = 3720;
    const rr = Math.hypot(this.x, this.z);
    if (rr > R) {
      const nx = -this.x / rr, nz = -this.z / rr;
      this.x = -nx * R; this.z = -nz * R;
      const vn = wx * nx + wz * nz;
      if (vn < 0) { wx -= nx * vn * 1.3; wz -= nz * vn * 1.3; }
    }
    // Convert world velocity back to body frame.
    this.vF = wx * fwdx + wz * fwdz;
    this.vLat = wx * leftx + wz * leftz;
    if (hitImpact > 1.2) {
      this.collisionEvent = { speed: hitImpact, x: hitX, z: hitZ };
      this.collisionTimer = 0.25;
      // Bigger hits kill some yaw energy and engine speed.
      if (hitImpact > 6) this.yawRate *= 0.72;
    }
  }

  step(dt, input, colliders = null) {
    const throttleIn = clamp(input.throttle || 0, 0, 1);
    const brakeIn = clamp(input.brake || 0, 0, 1);
    const steerIn = clamp(input.steer || 0, -1, 1);
    const handbrake = !!input.handbrake;

    this._updateForward();
    const fx = this._fwd.x, fz = this._fwd.z;
    const lx = this._left.x, lz = this._left.z;

    // Distances & direction states.
    let speedAbs = Math.hypot(this.vF, this.vLat);

    // --- Reverse / forward state machine -------------------------------------
    // Braking from speed to a stop never rolls straight into reverse: the brake
    // must be released and pressed again (or held from rest) before reverse engages.
    if (this.gearIndex === REVERSE) {
      this._needBrakeRelease = false;
      if (throttleIn > 0.15 && brakeIn < 0.1 && this.vF > -0.8) {
        this.gearIndex = 1;
        this.shiftTimer = 0.22;
        this.reverseHold = 0;
      }
    } else {
      if (brakeIn < 0.08) { this._needBrakeRelease = false; this._brakeForward = false; }
      if (brakeIn > 0.35 && this.vF > 2.0) this._brakeForward = true;
      if (brakeIn > 0.35 && throttleIn < 0.06 && this.vF < 0.6) {
        // Coming to a stop from forward speed arms the release latch instead.
        if (this._brakeForward) { this._needBrakeRelease = true; this._brakeForward = false; }
        if (!this._needBrakeRelease) this.reverseHold += dt;
        if (this.reverseHold > 0.5) {
          this.gearIndex = REVERSE;
          this.shiftTimer = 0.24;
          this.reverseHold = 0;
          this._needBrakeRelease = false;
        }
      } else {
        this.reverseHold = 0;
      }
    }
    const forwardGear = this.gearIndex !== REVERSE;
    // In reverse, the brake pedal becomes the accelerator.
    const pedal = forwardGear ? throttleIn : brakeIn;
    const brakePedal = forwardGear ? brakeIn : throttleIn;

    // --- Steering: speed-sensitive lock, rate-limited actuator ---------------
    const spd = Math.abs(this.vF);
    const maxSteer = 0.045 + 0.56 / (1 + spd * 0.095);
    const steerTarget = steerIn * maxSteer;
    const steerRate = Math.abs(steerTarget) > Math.abs(this.steer) && Math.sign(steerTarget) === Math.sign(this.steer || steerTarget)
      ? 3.4 : 5.2;
    const dSteer = steerTarget - this.steer;
    if (Math.abs(dSteer) < 0.0005) this.steer = steerTarget;
    else this.steer += Math.sign(dSteer) * Math.min(Math.abs(dSteer), steerRate * dt);

    // --- Auto gearbox --------------------------------------------------------
    if (this.shiftEvent > 0) this.shiftEvent -= dt;
    if (this.shiftTimer > 0) this.shiftTimer -= dt;
    const ratio = GEAR_RATIOS[this.gearIndex];
    const totalRatio = ratio * FINAL_DRIVE;
    const wheelRpm = (Math.abs(this.vF) / (2 * Math.PI * WHEEL_R)) * 60;
    let wheelDrivenRpm = wheelRpm * Math.abs(totalRatio);
    if (this.gearIndex === REVERSE) wheelDrivenRpm = wheelRpm * Math.abs(totalRatio);

    // Shift decisions (only when not already shifting).
    if (forwardGear && this.shiftTimer <= 0) {
      if (this.rpm > SHIFT_UP_RPM && this.gearIndex < GEAR_RATIOS.length - 1 && pedal > 0.15 && this.vF > 1.5) {
        this.gearIndex++;
        this.shiftTimer = 0.26;
        this.shiftEvent = 0.4;
      } else if (this.rpm < SHIFT_DOWN_RPM && this.gearIndex > 1 && this.vF > 0.5) {
        const newRatio = GEAR_RATIOS[this.gearIndex - 1];
        const projected = wheelDrivenRpm * (newRatio / ratio);
        if (projected < 6500) {
          this.gearIndex--;
          this.shiftTimer = 0.2;
          this.shiftEvent = 0.3;
        }
      }
    }

    // --- Engine RPM & torque --------------------------------------------------
    const curRatio = GEAR_RATIOS[this.gearIndex] * FINAL_DRIVE;
    const drivenRpm = (forwardGear ? Math.abs(this.vF) : Math.abs(this.vF)) / (2 * Math.PI * WHEEL_R) * 60 * Math.abs(curRatio);
    let targetRpm;
    if (this.shiftTimer > 0) {
      // During a shift the engine free-revs toward the new gear's match.
      targetRpm = clamp(drivenRpm + (SHIFT_UP_RPM - drivenRpm) * Math.min(1, Math.abs(curRatio / totalRatio)), IDLE_RPM, REDLINE);
    } else {
      const launching = forwardGear && this.gearIndex === 1 && drivenRpm < IDLE_RPM + pedal * 2100 && pedal > 0.05;
      const slipRpm = IDLE_RPM + pedal * 2350;
      targetRpm = clamp(Math.max(drivenRpm, launching ? slipRpm : IDLE_RPM), IDLE_RPM, REDLINE);
      if (this.vF < -0.5 && forwardGear) targetRpm = IDLE_RPM + pedal * 800;
    }
    const prevRpm = this.rpm;
    this.rpm = damp(this.rpm, targetRpm, 9.5, dt);
    // Blip on downshifts for responsiveness.
    if (this.shiftTimer > 0 && prevRpm < targetRpm) this.rpm = damp(this.rpm, targetRpm, 22, dt);

    let engineTq = torqueAt(this.rpm);
    // Part-throttle torque cut + rev limiter.
    let pedalEff = pedal;
    if (this.rpm > REDLINE - 120) pedalEff *= Math.max(0, (REDLINE - this.rpm) / 120);
    if (this.shiftTimer > 0) pedalEff = 0;
    this.engineTorque = engineTq * pedalEff;
    // Torque multiplication while launching from low speed (clutch slip region).
    let convMul = 1;
    const stallRpm = 2300;
    if (this.gearIndex === REVERSE || (forwardGear && this.gearIndex === 1)) {
      if (drivenRpm < stallRpm) {
        convMul = 1 + 0.55 * clamp(1 - drivenRpm / stallRpm, 0, 1) * Math.min(1, pedal * 1.4 + 0.1);
      }
    }
    let driveForce = (this.engineTorque * convMul * curRatio * DRIVE_EFF) / WHEEL_R;
    // RPM limiter cuts drive force too (engineTq * pedalEff handles most).

    // --- Tyre loads ------------------------------------------------------------
    const vSq = this.vF * this.vF;
    const downforce = DOWNFORCE_C * vSq;
    let FzF = (MASS * (G * B - this.ax * CG_H)) / L;
    let FzR = (MASS * (G * A + this.ax * CG_H)) / L;
    FzF = Math.max(MASS * G * 0.12, FzF) + downforce * 0.46;
    FzR = Math.max(MASS * G * 0.12, FzR) + downforce * 0.54;

    // --- Wetness & surface grip ------------------------------------------------
    const wet = this.wetness;
    const surf = this.surfaceInfo;
    const axleGripF = this.gripF * (this.gripF > 0.95 ? 1 - wet * 0.2 : 1 - wet * 0.07);
    const axleGripR = this.gripR * (this.gripR > 0.95 ? 1 - wet * 0.2 : 1 - wet * 0.07);
    const muF = axleGripF;
    const muR = axleGripR * (handbrake ? 0.58 : 1.0);
    const maxFyF = muF * FzF;
    const maxFyR = muR * FzR;
    this._maxRear = Math.max(1, axleGripR * FzR);

    // --- Longitudinal demand on driven (rear) axle -----------------------------
    let FxR = 0, FxF = 0;
    let wheelSpin = 0, frontLock = 0;
    const vSign = Math.abs(this.vF) > 0.05 ? Math.sign(this.vF) : 0;

    // Rear drive force limited by rear traction.
    const tractionR = axleGripR * FzR;
    let driveCmd = driveForce;
    if (this.inWater) driveCmd *= 0.82;
    // Body slip angle (velocity relative to heading) drives the stability assist.
    const betaNow = Math.atan2(this.vLat, Math.max(1.5, Math.abs(this.vF)));
    this._handbrakeOff = handbrake ? 0 : Math.min(1, this._handbrakeOff + dt);
    // ESC traction cut: once the body slides well past the grip limit, trim engine
    // torque so power cannot keep feeding the slide.
    if (forwardGear && !handbrake && this._handbrakeOff > 0.15 && Math.abs(betaNow) > 0.2) {
      driveCmd *= 1 - clamp((Math.abs(betaNow) - 0.2) / 0.3, 0, 0.85);
    }
    // Launch traction control: driving straight on tarmac the ECU trims torque
    // to just below the rear tyre limit so the car launches on grip instead of
    // roasting the tyres. Dialling in steering or sliding hands torque back to
    // the driver (and loose surfaces never get TC) so drifts stay playful.
    this.tcActive = 0;
    if (forwardGear && !handbrake && this.gripR >= 0.95 && Math.abs(this.steer) < 0.12 && Math.abs(betaNow) < 0.08) {
      const tcCap = tractionR * 0.985;
      const demand = Math.abs(driveCmd);
      if (demand > tcCap) {
        const excess = demand - tcCap;
        const cut = Math.min(excess, demand * 0.94);
        driveCmd -= Math.sign(driveCmd) * cut;
        this.tcActive = cut / Math.max(1, excess);
      }
    }
    if (this.tcActive > 0.85) {
      // TC is holding the tyre at its traction peak: just a hint of slip, and
      // the full grip budget is used for drive.
      wheelSpin = 0.22 * this.tcActive;
      if (Math.abs(driveCmd) > tractionR * 0.985) driveCmd = Math.sign(driveCmd) * tractionR * 0.985;
    } else if (Math.abs(driveCmd) > tractionR * 0.93) {
      // Wheelspin: engine overpowers available grip.
      wheelSpin = Math.min(2.4, Math.abs(driveCmd) / Math.max(1, tractionR));
      driveCmd = Math.sign(driveCmd) * tractionR * 0.93;
      // Beyond peak slip, longitudinal force falls off slightly.
      driveCmd *= 0.92;
    } else if (forwardGear && pedal > 0.2 && Math.abs(driveCmd) > tractionR * 0.78) {
      wheelSpin = Math.max(0, Math.abs(driveCmd) / Math.max(1, tractionR) - 0.78) * 2.2;
    }
    FxR += driveCmd;
    // Rear brakes.
    if (brakePedal > 0.01) {
      const rearBrakeCap = (brakePedal * BRAKE_MAX * (1 - BRAKE_BIAS_F)) * (handbrake ? 1.25 : 1);
      const bf = Math.min(rearBrakeCap, axleGripR * FzR * 0.98 + Math.abs(driveCmd) * 0.15);
      if (vSign !== 0) FxR += -vSign * bf;
    }
    // Handbrake locks the rear wheels: strong drag + reduced lateral grip (above).
    if (handbrake && vSign !== 0) {
      FxR += -vSign * axleGripR * FzR * 0.42;
      wheelSpin = Math.max(wheelSpin, 0.8);
    }
    // Front brakes.
    if (brakePedal > 0.01) {
      const frontBrakeCap = brakePedal * BRAKE_MAX * BRAKE_BIAS_F;
      const bfF = Math.min(frontBrakeCap, muF * FzF * 0.98);
      if (vSign !== 0) FxF = -vSign * bfF;
    }
    // Clamp rear longitudinal force to friction circle so combined slip works.
    if (Math.abs(FxR) > tractionR) { FxR = Math.sign(FxR) * tractionR; }
    if (Math.abs(FxF) > muF * FzF) { FxF = Math.sign(FxF) * muF * FzF; }

    // --- Slip angles & lateral forces -----------------------------------------
    const vxDen = Math.max(Math.abs(this.vF), 1.4);
    const dirSign = this.vF >= 0 ? 1 : -1;
    const alphaF = Math.atan2(this.vLat + A * this.yawRate, vxDen) - this.steer * dirSign;
    const alphaR = Math.atan2(this.vLat - B * this.yawRate, vxDen);
    // Low-speed lateral force blend keeps parking stable without floatiness.
    const lowBlend = clamp(Math.abs(this.vF) / 1.6, 0.08, 1);

    let FyF = -pacejka(alphaF, muF * FzF) * lowBlend;
    let FyR = -pacejka(alphaR, muR * FzR) * lowBlend;
    // Friction circle / combined slip.
    const latCapF = Math.sqrt(Math.max(0, maxFyF * maxFyF - FxF * FxF));
    const latCapR = Math.sqrt(Math.max(0, maxFyR * maxFyR - FxR * FxR));
    if (Math.abs(FyF) > latCapF) FyF = Math.sign(FyF) * latCapF;
    if (Math.abs(FyR) > latCapR) FyR = Math.sign(FyR) * latCapR;
    // Front wheel lock (visual / audio): heavy braking while steering.
    if (brakePedal > 0.75 && Math.abs(this.vF) > 3 && muF * FzF > 1) {
      frontLock = clamp((brakePedal * BRAKE_MAX * BRAKE_BIAS_F) / (muF * FzF) - 1, 0, 1);
    }
    // Lateral slip magnitude for smoke/audio (peak grip slip ≈ 0.2 rad).
    const latRatioR = Math.min(1, Math.abs(alphaR) / 0.24);
    const latRatioF = Math.min(1, Math.abs(alphaF) / 0.24);
    this.lateralSlipRear = Math.max(latRatioR, wheelSpin * 0.7);
    this.lateralSlipFront = latRatioF;
    this.wheelSlipRear = wheelSpin;
    this.wheelSlipFront = frontLock;

    // --- Resistances & gravity on slopes --------------------------------------
    const steer = this.steer;
    const cs = Math.cos(steer), sn = Math.sin(steer);
    const drag = DRAG_C * (this._waterF ? 2.4 : 1) * this.vF * speedAbs;
    const rollCoeff = this._rollCoeff !== undefined ? this._rollCoeff : surf.roll;
    const rollRes = rollCoeff * (FzF + FzR) * Math.tanh(this.vF / 0.6);
    // Gravity along the local surface (positive pitch = nose uphill).
    const gLong = -MASS * G * this.pitchSlope * 0.92;
    const gLat = -MASS * G * this.rollSlope * 0.92;

    // --- Sum body forces & integrate -------------------------------------------
    let FxBody = FxR + FxF * cs - FyF * sn - drag - rollRes + gLong;
    let FyBody = FyR + FyF * cs + FxF * sn + gLat;
    // Extra water resistance (wading drag from wheels/body).
    if (this._waterF) FyBody -= this.vLat * 950;
    // Yaw moment.
    let Mz = A * (FyF * cs + FxF * sn) - B * FyR;
    // Small aerodynamic yaw damping for high-speed stability.
    Mz -= this.yawRate * (Math.abs(this.vF) > 2 ? 60 + Math.abs(this.vF) * 6 : 260);

    // --- Stability assist (ESC-style yaw control) ------------------------------
    // Tracks a grip-limited reference yaw rate built from the steering angle.
    // When the rear steps out beyond the slip limit the reference is pulled back
    // and then reversed, so the chassis straightens instead of spinning.
    this.escActive = 0;
    if (!handbrake && this._handbrakeOff > 0.15 && forwardGear && this.vF > -0.5 && Math.hypot(this.vF, this.vLat) > 3) {
      const absF = Math.max(this.vF, 0.5);
      const muAvg = (axleGripF + axleGripR) * 0.5;
      const rMax = (muAvg * G * 0.94) / Math.max(absF, 4.5);
      let rRef = clamp((absF * Math.tan(this.steer)) / L, -rMax, rMax);
      const beta = betaNow;
      const betaAbs = Math.abs(beta);
      let slide = 0;
      if (betaAbs > ESC_BETA_LIMIT) {
        const over = betaAbs - ESC_BETA_LIMIT;
        const k = smoothstep(0, 0.12, over);
        rRef = rRef * (1 - k) + Math.sign(beta) * k * Math.max(rMax, 0.9) * 0.7;
        slide = clamp((over - 0.05) / 0.25, 0, 1);
      }
      const rErr = this.yawRate - rRef;
      const gain = ESC_YAW_GAIN * (1 + slide * 1.6);
      const maxT = ESC_MAX_TORQUE * (1 + slide * 1.9);
      const MzEsc = clamp(-rErr * IZ * gain, -maxT, maxT);
      if (Math.abs(MzEsc) > 25) this.escActive = Math.min(1, Math.abs(MzEsc) / ESC_MAX_TORQUE);
      Mz += MzEsc;
    }

    let vFnew = this.vF + (FxBody / MASS + this.yawRate * this.vLat) * dt;
    let vLatNew = this.vLat + (FyBody / MASS - this.yawRate * this.vF) * dt;
    let yawRateNew = this.yawRate + (Mz / IZ) * dt;

    // Static hold: at crawling speed with no drive force, stop cleanly and stay
    // put on grades a parked car could hold (no rolling away when unattended).
    const gradeHold = Math.abs(this.pitchSlope) < 0.26;
    if (Math.abs(vFnew) < 0.22 && driveCmd * vFnew <= 0.1 && Math.abs(this.vF) < 0.8) {
      if (gradeHold || brakePedal > 0.05 || handbrake || this.inWater) {
        vFnew = 0;
      }
    }
    // Kill sideways creep at rest (crowned roads / side slopes) unless the driver is on the power.
    if (speedAbs < 0.9 && Math.abs(vFnew) < 0.4 && pedal < 0.05) {
      vLatNew *= Math.exp(-dt * 14);
      if (Math.abs(vLatNew) < 0.06) vLatNew = 0;
      yawRateNew *= Math.exp(-dt * 9);
    } else if (Math.abs(vFnew) < 0.6) {
      // Low-speed yaw damping to avoid jitter at rest.
      yawRateNew *= Math.exp(-dt * 4.5);
    }

    // Longitudinal & lateral accelerations (body frame, for load transfer & visuals).
    vFnew = clamp(vFnew, -28, 105);
    vLatNew = clamp(vLatNew, -45, 45);
    yawRateNew = clamp(yawRateNew, -4.2, 4.2);

    this.ax = (vFnew - this.vF) / dt;
    this.ay = (vLatNew - this.vLat) / dt;
    // Remove the rotating-frame contribution for the weight-transfer signal.
    const axAccel = clamp(this.ax - this.yawRate * this.vLat, -22, 18);
    const ayAccel = clamp(this.ay + this.yawRate * vFnew, -20, 20);
    this.axSmooth = damp(this.axSmooth, axAccel, 7, dt);
    this.aySmooth = damp(this.aySmooth, ayAccel, 7, dt);
    // Use measured acceleration for next step's load transfer (smoother load shift).
    this.ax = lerp(this.ax, axAccel, 0.35);

    // Integrate world pose.
    const wx = fx * vFnew + lx * vLatNew;
    const wz = fz * vFnew + lz * vLatNew;
    this.vF = vFnew; this.vLat = vLatNew; this.yawRate = yawRateNew;
    this.x += wx * dt;
    this.z += wz * dt;
    this.yaw += this.yawRate * dt;
    // Wrap yaw to avoid precision drift.
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
    else if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;

    // --- Collisions -------------------------------------------------------------
    if (colliders) this._resolveCollisions(colliders);

    // --- Ground follow, outputs ------------------------------------------------
    this._updateForward();
    this._sampleAll();
    // Blend vertical position for suspension compliance over crests.
    this.y = damp(this.y, this._groundY, 22, dt);
    const speed = Math.hypot(this.vF, this.vLat);
    this.speed = speed;
    this.speedKmh = Math.abs(this.vF) * 3.6;
    this.speedMph = this.speedKmh * 0.621371;
    this.rpmNorm = clamp((this.rpm - IDLE_RPM) / (REDLINE - IDLE_RPM), 0, 1);
    this.throttle = throttleIn;
    this.brake = brakeIn;
    this.handbrake = handbrake;
    this.braking = brakePedal > 0.05 || handbrake;
    this.wheelSpinAngle += (this.vF / WHEEL_R) * dt;
    if (this.collisionTimer > 0) this.collisionTimer -= dt;
  }

  get gearLabel() {
    return this.gearIndex === REVERSE ? 'R' : String(this.gearIndex);
  }

  getGearRatios() {
    return GEAR_RATIOS;
  }
}

function pxPos(cx, nx) { return cx + nx * 0.9; }
function pzPos(cz, nz) { return cz + nz * 0.9; }
