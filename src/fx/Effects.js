// Vehicle & weather effects:
//  - pooled soft particles (tyre smoke, gravel dust, mud, river spray, impact puffs)
//  - ring-buffer instanced skid marks aligned to the road
//  - camera-following rain streaks driven by the sky's rain amount
// All emission scales with the particle-quality setting and surface types.

import * as THREE from 'three';
import { clamp, damp } from '../world/Geo.js';
import { makeParticleTexture } from '../render/Textures.js';

const MAX_PARTICLES = 520;

const PARTICLE_VERT = /* glsl */`
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  uniform float uScale;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float dist = max(0.6, -mv.z);
    gl_PointSize = clamp(aSize * uScale / dist, 1.0, 190.0);
    vAlpha = aAlpha * smoothstep(0.25, 1.4, dist);
  }
`;

const PARTICLE_FRAG = /* glsl */`
  uniform sampler2D uMap;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    float a = t.a * vAlpha;
    if (a < 0.006) discard;
    gl_FragColor = vec4(vColor, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const TYPE_PRESETS = {
  smoke: { c: [0.86, 0.86, 0.88], size0: 0.55, size1: 2.7, life: [0.9, 1.7], alpha: 0.42, grav: 0.55, drag: 1.9, rise: 0.85 },
  dust: { c: [0.68, 0.59, 0.44], size0: 0.5, size1: 2.5, life: [0.7, 1.4], alpha: 0.36, grav: 0.15, drag: 2.1, rise: 0.5 },
  mud: { c: [0.27, 0.2, 0.14], size0: 0.35, size1: 1.4, life: [0.45, 0.95], alpha: 0.55, grav: 5.5, drag: 1.2, rise: 0.2 },
  spray: { c: [0.82, 0.9, 0.95], size0: 0.32, size1: 1.35, life: [0.4, 0.8], alpha: 0.5, grav: 6.5, drag: 1.4, rise: 1.2 },
  impact: { c: [0.74, 0.66, 0.52], size0: 0.6, size1: 2.8, life: [0.5, 1.0], alpha: 0.45, grav: 0.4, drag: 2.4, rise: 0.7 },
};

class ParticlePool {
  constructor(scene, pixelRatioFn) {
    this.pixelRatioFn = pixelRatioFn || (() => 1);
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAX_PARTICLES * 3);
    this.col = new Float32Array(MAX_PARTICLES * 3);
    this.size = new Float32Array(MAX_PARTICLES);
    this.alpha = new Float32Array(MAX_PARTICLES);
    for (let i = 0; i < MAX_PARTICLES; i++) this.pos[i * 3 + 1] = -10000;
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    // Disable automatic frustum culling against a stale bounding sphere.
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.material = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: makeParticleTexture() }, uScale: { value: 300 } },
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.points.name = 'fx-particles';
    scene.add(this.points);

    // Simulation arrays.
    this.vx = new Float32Array(MAX_PARTICLES);
    this.vy = new Float32Array(MAX_PARTICLES);
    this.vz = new Float32Array(MAX_PARTICLES);
    this.life = new Float32Array(MAX_PARTICLES);
    this.maxLife = new Float32Array(MAX_PARTICLES);
    this.s0 = new Float32Array(MAX_PARTICLES);
    this.s1 = new Float32Array(MAX_PARTICLES);
    this.a0 = new Float32Array(MAX_PARTICLES);
    this.grav = new Float32Array(MAX_PARTICLES);
    this.drag = new Float32Array(MAX_PARTICLES);
    this.rise = new Float32Array(MAX_PARTICLES);
    this.cursor = 0;
    this.active = 0;
    this.budget = MAX_PARTICLES;
  }

  spawn(type, x, y, z, vx, vy, vz, sizeMul = 1, alphaMul = 1) {
    if (this.active >= this.budget) return false;
    const t = TYPE_PRESETS[type] || TYPE_PRESETS.dust;
    // Find a dead slot starting at cursor.
    let idx = -1;
    for (let n = 0; n < MAX_PARTICLES; n++) {
      const i = (this.cursor + n) % MAX_PARTICLES;
      if (this.life[i] <= 0) { idx = i; this.cursor = (i + 1) % MAX_PARTICLES; break; }
    }
    if (idx < 0) return false;
    const i3 = idx * 3;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vx[idx] = vx; this.vy[idx] = vy; this.vz[idx] = vz;
    const life = t.life[0] + Math.random() * (t.life[1] - t.life[0]);
    this.life[idx] = life; this.maxLife[idx] = life;
    this.s0[idx] = t.size0 * sizeMul; this.s1[idx] = t.size1 * sizeMul;
    this.a0[idx] = t.alpha * alphaMul;
    this.col[i3] = t.c[0]; this.col[i3 + 1] = t.c[1]; this.col[i3 + 2] = t.c[2];
    this.grav[idx] = t.grav; this.drag[idx] = t.drag; this.rise[idx] = t.rise;
    this.active++;
    return true;
  }

  update(dt, pixelRatio) {
    const pos = this.pos, alpha = this.alpha, size = this.size;
    let active = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      let l = this.life[i];
      if (l <= 0) { alpha[i] = 0; size[i] = 0; continue; }
      l -= dt;
      if (l <= 0) {
        this.life[i] = 0; alpha[i] = 0; size[i] = 0;
        pos[i * 3 + 1] = -10000;
        continue;
      }
      this.life[i] = l;
      active++;
      const i3 = i * 3;
      const d = Math.exp(-dt * this.drag[i]);
      this.vx[i] *= d; this.vz[i] *= d;
      this.vy[i] = this.vy[i] * d + (this.rise[i] - this.grav[i]) * dt;
      pos[i3] += this.vx[i] * dt;
      pos[i3 + 1] += this.vy[i] * dt;
      pos[i3 + 2] += this.vz[i] * dt;
      const u = 1 - l / this.maxLife[i];
      const e = 1 - (1 - u) * (1 - u);
      size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * e;
      // Quick fade-in, smooth fade-out.
      const fadeIn = Math.min(1, u * 6);
      const fadeOut = 1 - u * u;
      alpha[i] = this.a0[i] * fadeIn * fadeOut;
    }
    this.active = active;
    const geo = this.points.geometry;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aColor.needsUpdate = true;
    geo.attributes.aSize.needsUpdate = true;
    geo.attributes.aAlpha.needsUpdate = true;
    this.material.uniforms.uScale.value = 340 * (pixelRatio || 1) * 0.75;
  }
}

class SkidMarks {
  constructor(scene, max = 420) {
    this.max = max;
    const geo = new THREE.PlaneGeometry(0.27, 0.62);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x0b0b0c, transparent: true, opacity: 0.46, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.name = 'fx-skidmarks';
    this.mesh.count = 0;
    scene.add(this.mesh);
    this.cursor = 0;
    this.count = 0;
    this.last = [new THREE.Vector2(1e9, 1e9), new THREE.Vector2(1e9, 1e9)];
    this._dummy = new THREE.Object3D();
    this.dirty = false;
    this.colorWet = 0;
  }

  add(x, y, z, yaw, pitch, widthScale = 1) {
    const d = this._dummy;
    d.position.set(x, y, z);
    d.rotation.set(pitch || 0, yaw, 0, 'YXZ');
    d.scale.set(widthScale, 1, 1);
    d.updateMatrix();
    this.mesh.setMatrixAt(this.cursor, d.matrix);
    this.cursor = (this.cursor + 1) % this.max;
    this.count = Math.min(this.max, this.count + 1);
    this.mesh.count = this.count;
    this.dirty = true;
  }

  flush() {
    if (!this.dirty) return;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.dirty = false;
  }
}

class RainSystem {
  constructor(scene, count = 620) {
    this.count = count;
    this.offsets = new Float32Array(count * 3);
    this.speeds = new Float32Array(count);
    this.positions = new Float32Array(count * 6);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.LineBasicMaterial({
      color: 0xb9d0e4, transparent: true, opacity: 0.32, depthWrite: false, fog: false,
    });
    this.lines = new THREE.LineSegments(geo, this.material);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 6;
    this.lines.visible = false;
    this.lines.name = 'fx-rain';
    scene.add(this.lines);
    for (let i = 0; i < count; i++) {
      this.offsets[i * 3] = (Math.random() - 0.5) * 46;
      this.offsets[i * 3 + 1] = Math.random() * 18 - 5;
      this.offsets[i * 3 + 2] = (Math.random() - 0.5) * 46;
      this.speeds[i] = 22 + Math.random() * 12;
    }
  }

  update(dt, cameraPos, rain, maxCount) {
    const active = Math.floor(this.count * clamp(rain * 1.25, 0, 1));
    this.lines.visible = active > 4;
    if (!this.lines.visible) return;
    const n = Math.min(this.count, maxCount || this.count);
    this.material.opacity = 0.16 + 0.26 * clamp(rain, 0, 1);
    const ox = cameraPos.x, oy = cameraPos.y, oz = cameraPos.z;
    const len = 0.55 + rain * 0.45;
    const slantX = 1.1, slantZ = 0.55;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      let y = this.offsets[i3 + 1] - this.speeds[i] * dt;
      if (y < -5) y += 18;
      this.offsets[i3 + 1] = y;
      const x = ox + this.offsets[i3];
      const wy = oy + y;
      const z = oz + this.offsets[i3 + 2];
      const p = i * 6;
      if (i < active) {
        this.positions[p] = x; this.positions[p + 1] = wy; this.positions[p + 2] = z;
        this.positions[p + 3] = x + slantX * 0.06; this.positions[p + 4] = wy + len; this.positions[p + 5] = z + slantZ * 0.06;
      } else {
        this.positions[p] = 0; this.positions[p + 1] = -9999; this.positions[p + 2] = 0;
        this.positions[p + 3] = 0; this.positions[p + 4] = -9999; this.positions[p + 5] = 0;
      }
    }
    this.lines.geometry.setDrawRange(0, n * 2);
    this.lines.geometry.attributes.position.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene, settings, rendererWrapper) {
    this.settings = settings;
    this.rendererWrapper = rendererWrapper;
    this.particles = new ParticlePool(scene, () => (rendererWrapper ? rendererWrapper.pixelRatio : 1));
    this.skids = new SkidMarks(scene, 440);
    this.rain = new RainSystem(scene, 560);
    this.emitAcc = { smoke: 0, offroad: 0, spray: 0 };
    this.applyQuality();
  }

  applyQuality() {
    const s = this.settings;
    const q = clamp(s.get('particles') ?? 1, 0.2, 1.4);
    this.quality = q;
    this.particles.budget = Math.floor(MAX_PARTICLES * clamp(q, 0.25, 1));
    this.rainMax = Math.floor(560 * clamp(q, 0.3, 1));
    this.skidMarksEnabled = s.get('terrainDetail') >= 1 || s.get('qualityPreset') !== 'verylow';
  }

  update(dt, physics, camera, sky, cameraMode) {
    if (!physics) return;
    const p = physics;
    const s = this.settings;
    const q = this.quality;
    const dpr = this.rendererWrapper ? this.rendererWrapper.pixelRatio : 1;

    // --- Body frame vectors ---------------------------------------------------
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    const fwdX = -sy, fwdZ = -cy;
    const leftX = -cy, leftZ = sy;
    const speed = p.speed;
    const speedK = clamp(speed / 30, 0, 1);
    const wheelR = [0.84, -0.84, 0.84, -0.84];
    const wheelF = [1.31, 1.31, -1.39, -1.39];
    const wp = (i) => ({
      x: p.x + fwdX * wheelF[i] + leftX * wheelR[i],
      z: p.z + fwdZ * wheelF[i] + leftZ * wheelR[i],
      y: [p.hFL, p.hFR, p.hRL, p.hRR][i],
    });

    const rearSlip = Math.max(p.wheelSlipRear * 0.9, p.lateralSlipRear * (Math.abs(p.vLat) > 1.2 ? 1 : 0.4), p.handbrake && speed > 3 ? 0.8 : 0);
    const frontSlip = p.wheelSlipFront;

    // --- Tyre smoke on asphalt & gravel ---------------------------------------
    if (p.onRoad && p.surfaceInfo.skid !== false && rearSlip > 0.28 && q > 0.22) {
      const rate = (rearSlip * 42 + (p.handbrake ? 20 : 0)) * Math.min(1.2, q + 0.15);
      this.emitAcc.smoke += rate * dt;
      const dustType = p.surface === 'gravel' ? 'dust' : 'smoke';
      while (this.emitAcc.smoke >= 1) {
        this.emitAcc.smoke -= 1;
        for (const i of [2, 3]) {
          const w = wp(i);
          const jitter = 0.25;
          this.particles.spawn(
            dustType,
            w.x + (Math.random() - 0.5) * jitter, w.y + 0.15, w.z + (Math.random() - 0.5) * jitter,
            -fwdX * speed * 0.12 + leftX * (Math.random() - 0.5) * 1.8 + (Math.random() - 0.5) * 1.2,
            0.5 + Math.random() * 0.9,
            -fwdZ * speed * 0.12 + leftZ * (Math.random() - 0.5) * 1.8 + (Math.random() - 0.5) * 1.2,
            0.85 + Math.random() * 0.5,
            p.surface === 'gravel' ? 0.75 : 1.0
          );
        }
      }
    } else {
      this.emitAcc.smoke = 0;
    }

    // --- Off-road dust / mud roost --------------------------------------------
    if (!p.onRoad && !p.inWater && speed > 2.2 && q > 0.22) {
      const type = p.surface === 'mud' ? 'mud' : (p.surface === 'grass' || p.surface === 'rock') ? 'dust' : 'dust';
      const surfK = type === 'mud' ? 1.25 : p.surface === 'gravel' ? 0.9 : 0.55;
      const rate = (6 + speed * 1.35) * surfK * (0.55 + rearSlip * 1.3) * Math.min(1.2, q + 0.1);
      this.emitAcc.offroad += rate * dt;
      while (this.emitAcc.offroad >= 1) {
        this.emitAcc.offroad -= 1;
        const i = Math.random() < 0.55 ? 2 : 3;
        const w = wp(i);
        this.particles.spawn(
          type,
          w.x + (Math.random() - 0.5) * 0.3, w.y + 0.12, w.z + (Math.random() - 0.5) * 0.3,
          -fwdX * (1.5 + speed * 0.22) + leftX * (Math.random() - 0.5) * 2.2,
          0.6 + Math.random() * 1.3 + (type === 'mud' ? 1.6 : 0),
          -fwdZ * (1.5 + speed * 0.22) + leftZ * (Math.random() - 0.5) * 2.2,
          (type === 'mud' ? 0.55 : 0.7) + Math.random() * 0.5 * speedK,
          type === 'mud' ? 1.0 : 0.85
        );
      }
    } else {
      this.emitAcc.offroad = 0;
    }
    // Front-lock brake dust puffs.
    if (p.braking && frontSlip > 0.4 && p.surfaceInfo.skid !== false && speed > 4 && q > 0.25) {
      if (Math.random() < dt * 30) {
        const i = Math.random() < 0.5 ? 0 : 1;
        const w = wp(i);
        this.particles.spawn('smoke', w.x, w.y + 0.18, w.z, -fwdX * speed * 0.1 + (Math.random() - 0.5), 0.5, -fwdZ * speed * 0.1 + (Math.random() - 0.5), 0.7, 0.7);
      }
    }

    // --- River spray ------------------------------------------------------------
    if ((p.inWater || p._waterF) && speed > 1.2 && q > 0.22) {
      const rate = (8 + speed * 2.2) * Math.min(1.2, q + 0.1);
      this.emitAcc.spray += rate * dt;
      while (this.emitAcc.spray >= 1) {
        this.emitAcc.spray -= 1;
        const i = Math.random() < 0.5 ? 0 : 1;
        const w = wp(i);
        const side = i === 0 ? 1 : -1;
        this.particles.spawn(
          'spray',
          w.x + leftX * side * 0.2, Math.max(p.y + 0.12, 22.0), w.z + leftZ * side * 0.2,
          leftX * side * (1.6 + Math.random() * 1.8) + fwdX * speed * 0.22,
          1.2 + Math.random() * 1.6,
          leftZ * side * (1.6 + Math.random() * 1.8) + fwdZ * speed * 0.22,
          0.8 + Math.random() * 0.6, 0.9
        );
      }
    } else {
      this.emitAcc.spray = 0;
    }

    // --- Collision impact burst ---------------------------------------------------
    if (p.collisionEvent) {
      const ev = p.collisionEvent;
      p.collisionEvent = null;
      const n = Math.round(clamp(ev.speed * 2.2, 6, 26) * clamp(q + 0.2, 0.2, 1));
      for (let k = 0; k < n; k++) {
        this.particles.spawn(
          'impact', ev.x + (Math.random() - 0.5) * 0.8, p.y + 0.5 + Math.random() * 0.4, ev.z + (Math.random() - 0.5) * 0.8,
          (Math.random() - 0.5) * 4.5, 0.8 + Math.random() * 2.4, (Math.random() - 0.5) * 4.5,
          0.7 + Math.random() * 0.6, 0.9
        );
      }
    }

    // --- Skid marks -------------------------------------------------------------------
    if (this.skidMarksEnabled && p.onRoad && p.surfaceInfo.skid !== false && rearSlip > 0.32 && speed > 2.5) {
      for (const i of [2, 3]) {
        const w = wp(i);
        const last = this.skids.last[i === 2 ? 0 : 1];
        const dx = w.x - last.x, dz = w.z - last.y;
        if (dx * dx + dz * dz > 0.26 * 0.26) {
          last.set(w.x, w.z);
          // Align with the road slope and sit a hair above the asphalt so it never z-fights.
          const pitch = Math.atan(p.pitchSlope);
          this.skids.add(w.x, w.y + 0.022, w.z, p.yaw, pitch, rearSlip > 0.7 ? 1.15 : 0.95);
        }
      }
    } else {
      this.skids.last[0].set(1e9, 1e9);
      this.skids.last[1].set(1e9, 1e9);
    }
    this.skids.flush();

    // --- Simulate & rain -------------------------------------------------------------
    this.particles.update(dt, dpr);
    if (sky) this.rain.update(dt, camera.position, sky.rainAmount, this.rainMax);
  }

  getStats() {
    return { particlesActive: this.particles.active, particlesBudget: this.particles.budget, skids: this.skids.count };
  }
}
