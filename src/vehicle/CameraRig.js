// Camera rig: attract orbit (menus), chase, close chase, hood and cockpit views.
// Speed-reactive FOV, terrain clearance, collision shake and smooth heading lag.

import * as THREE from 'three';
import { clamp, lerp, damp, wrapAngle } from '../world/Geo.js';

export const CAMERA_MODES = ['chase', 'close', 'hood', 'cockpit'];
const CAMERA_LABELS = { chase: 'Chase', close: 'Close Chase', hood: 'Hood', cockpit: 'Cockpit' };

export class CameraRig {
  constructor(camera, sampler, settings) {
    this.camera = camera;
    this.sampler = sampler;
    this.settings = settings;
    this.mode = settings.get('cameraMode') || 'chase';
    if (!CAMERA_MODES.includes(this.mode)) this.mode = 'chase';
    this.camYaw = 0;
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.fov = 60;
    this.shake = 0;
    this.shakeTime = 0;
    this.attractAngle = 0.6;
    this.initialized = false;
    this._v = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this.rewindTemplate = false;
    this.orbitBoost = 0;
  }

  get modeLabel() {
    return CAMERA_LABELS[this.mode] || this.mode;
  }

  setMode(mode) {
    if (!CAMERA_MODES.includes(mode)) return;
    this.mode = mode;
    this.settings.set('cameraMode', mode);
  }

  nextMode() {
    const i = CAMERA_MODES.indexOf(this.mode);
    this.setMode(CAMERA_MODES[(i + 1) % CAMERA_MODES.length]);
    return this.mode;
  }

  addShake(amount) {
    this.shake = Math.min(1.6, this.shake + amount);
  }

  snap(physics, model = null) {
    this.camYaw = physics.yaw;
    this.attractAngle = physics.yaw + 0.7;
    this.initialized = false;
    this.update(0.016, physics, model, { attract: false });
  }

  _terrainY(x, z) {
    return this.sampler ? this.sampler.heightAt(x, z) : 0;
  }

  // Attract camera for main menu: slow cinematic orbit around the parked car.
  _attract(dt, physics, model) {
    this.attractAngle += dt * 0.11;
    const t = this.attractAngle;
    const radius = 7.4 + Math.sin(t * 0.7) * 1.3;
    const height = 1.55 + Math.sin(t * 0.53 + 1.2) * 0.72;
    const fx = Math.sin(physics.yaw), fz = Math.cos(physics.yaw);
    const px = physics.x + Math.cos(t) * radius * 0.95 + fx * 0.3;
    const pz = physics.z + Math.sin(t) * radius * 0.95 + fz * 0.3;
    let py = physics.y + height;
    const ground = this._terrainY(px, pz);
    if (py < ground + 0.6) py = ground + 0.6;
    const k = this.initialized ? 1 - Math.exp(-dt * 5) : 1;
    this.camPos.x = lerp(this.camPos.x, px, k);
    this.camPos.y = lerp(this.camPos.y, py, k);
    this.camPos.z = lerp(this.camPos.z, pz, k);
    const lx = physics.x, ly = physics.y + 0.72, lz = physics.z;
    this.camLook.x = lerp(this.camLook.x, lx, k);
    this.camLook.y = lerp(this.camLook.y, ly, k);
    this.camLook.z = lerp(this.camLook.z, lz, k);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    this.fov = damp(this.fov, 42, 4, dt);
    this._applyFov(dt);
    this.initialized = true;
    if (model) {
      model.canopyMesh.visible = true;
      model.roofMesh.visible = true;
      if (model.interior) model.interior.visible = false;
    }
  }

  update(dt, physics, model, opts = {}) {
    if (opts.attract) {
      this._attract(dt, physics, model);
      return;
    }
    const mode = this.mode;
    const speed = physics.speed;

    // Hide canopy/roof from inside the cabin for cockpit view.
    const inside = mode === 'cockpit';
    if (model) {
      model.canopyMesh.visible = !inside;
      model.roofMesh.visible = !inside;
      // The steering wheel, dash and pillars are only worth drawing from inside.
      if (model.interior) model.interior.visible = inside;
    }

    if (mode === 'hood' || mode === 'cockpit') {
      // Rigidly attached to the animated body (no positional smoothing, so at
      // speed the camera can never lag back into the bodywork).
      if (model) {
        model.root.updateMatrixWorld(true);
        if (mode === 'hood') this._v.set(0, 1.07, -1.3);
        else this._v.set(-0.34, 1.16, 0.22);
        model.body.localToWorld(this._v);
        this.camPos.copy(this._v);
        this.camera.position.copy(this._v);
        // Camera looks down local -Z, which is also the car's forward axis, so
        // the body quaternion applies directly.
        model.body.getWorldQuaternion(this._q);
        this.camera.quaternion.copy(this._q);
        // Subtle counter-roll so the horizon stays readable while cornering.
        if (mode === 'cockpit') this.camera.rotateZ(-model.roll * 0.55);
        const baseFov = mode === 'hood' ? 64 : 60;
        const targetFov = baseFov + clamp(speed / 80, 0, 1) * 13;
        this.fov = damp(this.fov, targetFov, 3.5, dt);
        this._applyShake(dt, physics, mode === 'hood' ? 0.3 : 0.22);
        this._applyFov(dt);
        this.initialized = true;
        return;
      }
    }

    // --- Chase / close chase ------------------------------------------------
    const close = mode === 'close';
    const dist = close ? 4.05 : 5.95;
    const height = close ? 1.55 : 2.08;
    const baseFov = close ? 62 : 58;

    // Heading follow: blend toward velocity heading while drifting for style.
    let targetYaw = physics.yaw;
    if (speed > 4) {
      const s = Math.sin(physics.yaw), c = Math.cos(physics.yaw);
      const wvx = -s * physics.vF - c * physics.vLat;
      const wvz = -c * physics.vF + s * physics.vLat;
      const velYaw = Math.atan2(-wvx, -wvz);
      const dyaw = Math.abs(wrapAngle(velYaw - physics.yaw));
      if (dyaw < 1.2) targetYaw = physics.yaw + wrapAngle(velYaw - physics.yaw) * 0.38;
    }
    const followRate = 3.6 + clamp(speed * 0.06, 0, 2.2);
    if (!this.initialized) this.camYaw = targetYaw;
    this.camYaw += wrapAngle(targetYaw - this.camYaw) * (1 - Math.exp(-followRate * dt));

    const bx = Math.sin(this.camYaw), bz = Math.cos(this.camYaw);
    const fx = -Math.sin(physics.yaw), fz = -Math.cos(physics.yaw);
    // At speed the camera pulls back slightly and drops for a planted feel.
    const speedPull = clamp(speed / 70, 0, 1);
    const d = dist + speedPull * 0.75;
    let px = physics.x + bx * d;
    let pz = physics.z + bz * d;
    let py = physics.y + height + speedPull * 0.12;
    const ground = this._terrainY(px, pz);
    if (py < ground + 0.62) py = ground + 0.62;
    // Smooth position; vertical smoothing is snappier than horizontal lag? Use uniform.
    const k = this.initialized ? 1 - Math.exp(-dt * 11) : 1;
    this.camPos.x = lerp(this.camPos.x, px, k);
    this.camPos.y = lerp(this.camPos.y, py, k);
    this.camPos.z = lerp(this.camPos.z, pz, k);
    // Final safety clamp after smoothing (hills / crests).
    const g2 = this._terrainY(this.camPos.x, this.camPos.z);
    if (this.camPos.y < g2 + 0.5) this.camPos.y = g2 + 0.5;

    const lookDist = (close ? 2.6 : 3.4) + speedPull * 2.6;
    const lxT = physics.x + fx * lookDist + bx * (close ? 0.2 : 0.0);
    const lyT = physics.y + (close ? 0.95 : 1.05);
    const lzT = physics.z + fz * lookDist + bz * (close ? 0.2 : 0.0);
    const lk = this.initialized ? 1 - Math.exp(-dt * 14) : 1;
    this.camLook.x = lerp(this.camLook.x, lxT, lk);
    this.camLook.y = lerp(this.camLook.y, lyT, lk);
    this.camLook.z = lerp(this.camLook.z, lzT, lk);

    this.camera.position.copy(this.camPos);
    // Shake before lookAt target for positional, plus tiny roll.
    this._applyShake(dt, physics, 1.0);
    this.camera.lookAt(this.camLook);
    if (this.shake > 0.001) {
      this.camera.rotation.z += Math.sin(this.shakeTime * 47.0) * this.shake * 0.006;
    }
    const targetFov = baseFov + clamp(speed / 76, 0, 1) * 15 + (physics.wheelSlipRear > 0.5 ? 1.5 : 0);
    this.fov = damp(this.fov, targetFov, 3.2, dt);
    this._applyFov(dt);
    this.initialized = true;
  }

  _applyShake(dt, physics, scale) {
    this.shake = Math.max(0, this.shake - dt * 1.8 * (0.6 + this.shake));
    const user = clamp(this.settings.get('cameraShake') ?? 1, 0, 2);
    if (user <= 0) { this.shake = 0; return; }
    this.shakeTime += dt;
    // Continuous speed/roughness rumble.
    const speedK = clamp(physics.speed / 60, 0, 1);
    const rough = physics.surfaceInfo ? physics.surfaceInfo.rough : 0.2;
    const rumble = speedK * (0.011 + rough * 0.022) * user * scale + this.shake * 0.055 * user * scale;
    if (rumble < 0.0004) return;
    const t = this.shakeTime;
    this.camera.position.x += Math.sin(t * 37.1) * rumble * 0.5;
    this.camera.position.y += Math.sin(t * 43.7 + 1.3) * rumble * 0.75;
    this.camera.position.z += Math.cos(t * 31.3 + 0.4) * rumble * 0.35;
  }

  _applyFov(dt) {
    const cam = this.camera;
    if (Math.abs(cam.fov - this.fov) > 0.01) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }
}
