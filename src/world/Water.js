// Mirrorwater River: animated PBR-inspired water shader with fresnel sky
// reflection, sun glints, shoreline foam, rain ripples and distance fog.

import * as THREE from 'three';
import { WORLD, riverCenterX, riverHalfWidth } from './Geo.js';

const WATER_VERT = /* glsl */`
  #include <fog_pars_vertex>
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const WATER_FRAG = /* glsl */`
  #include <fog_pars_fragment>
  precision highp float;
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyTop;
  uniform vec3 uSkyHorizon;
  uniform vec3 uDeep;
  uniform vec3 uShallow;
  uniform float uRain;
  uniform float uNight;
  varying vec2 vUv;
  varying vec3 vWorldPos;

  float wave(vec2 p, vec2 dir, float freq, float speed, float t) {
    return sin(dot(p, dir) * freq + t * speed);
  }

  void main() {
    vec2 p = vWorldPos.xz;
    float t = uTime;
    // Analytic gradient of layered directional waves.
    vec2 g = vec2(0.0);
    vec2 d1 = normalize(vec2(1.0, 0.35));
    vec2 d2 = normalize(vec2(-0.3, 1.0));
    vec2 d3 = normalize(vec2(0.7, -0.7));
    float ph1 = dot(p, d1) * 0.42 + t * 1.25;
    float ph2 = dot(p, d2) * 0.85 - t * 1.6;
    float ph3 = dot(p, d3) * 1.9 + t * 2.2;
    g += d1 * cos(ph1) * 0.085;
    g += d2 * cos(ph2) * 0.055;
    g += d3 * cos(ph3) * 0.03;
    // Rain rings: extra high-frequency ripple energy.
    g += vec2(sin(p.x * 7.3 + t * 9.0), cos(p.y * 6.7 - t * 8.0)) * 0.035 * uRain;
    vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndv = max(dot(N, V), 0.0);
    float fres = 0.035 + 0.965 * pow(1.0 - ndv, 4.2);
    fres = clamp(fres, 0.0, 0.92);
    vec3 R = reflect(-V, N);
    float up = clamp(R.y, 0.0, 1.0);
    vec3 skyCol = mix(uSkyHorizon, uSkyTop, pow(up, 0.52));
    // Sun/moon specular glint.
    vec3 L = normalize(uSunDir);
    float spec = pow(max(dot(R, L), 0.0), 220.0) * 3.2 + pow(max(dot(R, L), 0.0), 24.0) * 0.18;
    vec3 glint = uSunColor * spec * (1.0 - uRain * 0.6);
    // Water body colour with slow drifting variation.
    float bodyMix = 0.35 + 0.3 * sin(p.y * 0.11 + p.x * 0.035 + t * 0.35);
    vec3 body = mix(uDeep, uShallow, bodyMix) * (1.0 - uNight * 0.55);
    vec3 col = mix(body, skyCol, fres) + glint;
    // Shoreline foam near both ribbon edges (uv.x 0..1 across the river).
    float edgeDist = abs(vUv.x - 0.5) * 2.0;
    float shore = smoothstep(0.78, 1.0, edgeDist);
    float foamN = 0.5 + 0.5 * sin(vUv.y * 90.0 + p.y * 0.5 + t * 1.7 + sin(p.x * 1.3) * 2.0);
    float foam = shore * (0.35 + 0.65 * foamN) * (1.0 - uRain * 0.2) + uRain * 0.05 * foamN;
    col = mix(col, vec3(0.78, 0.85, 0.87) * (1.0 - uNight * 0.55), clamp(foam, 0.0, 1.0) * 0.55);
    float alpha = mix(0.84, 0.96, shore);
    gl_FragColor = vec4(col, alpha);
    #include <fog_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class Water {
  constructor(scene, settings) {
    this.scene = scene;
    this.settings = settings;
    this.mesh = null;
    this.uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.4) },
        uSunColor: { value: new THREE.Color(0xfff4dc) },
        uSkyTop: { value: new THREE.Color(0x2a6cc8) },
        uSkyHorizon: { value: new THREE.Color(0xbdd9ee) },
        uDeep: { value: new THREE.Color(0x10333b) },
        uShallow: { value: new THREE.Color(0x2f6b6a) },
        uRain: { value: 0 },
        uNight: { value: 0 },
      },
    ]);
    // merge() clones uniform values; keep a direct reference to each.
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      transparent: true,
      depthWrite: false,
      fog: true,
      side: THREE.FrontSide,
    });
    this.material.name = 'water';
    this._build();
  }

  _build() {
    const zMin = WORLD.riverStartZ + 6;
    const zMax = WORLD.riverEndZ - 6;
    const stepZ = 10;
    const cols = 5; // across-river subdivisions for smoother speculars
    const rows = Math.floor((zMax - zMin) / stepZ) + 1;
    const count = rows * (cols + 1);
    const pos = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    let vi = 0;
    const y = WORLD.waterLevel;
    for (let r = 0; r < rows; r++) {
      const z = zMin + r * stepZ;
      const cx = riverCenterX(z);
      const hw = riverHalfWidth(z) * 2.2;
      // Taper ribbon ends into the terrain so no hard edge appears.
      const endFade = Math.min(1, Math.min(z - zMin, zMax - z) / 90);
      const w = hw * (0.35 + 0.65 * endFade);
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        pos[vi * 3] = cx + (u * 2 - 1) * w;
        pos[vi * 3 + 1] = y;
        pos[vi * 3 + 2] = z;
        uv[vi * 2] = u;
        uv[vi * 2 + 1] = z / 30;
        vi++;
      }
    }
    const idx = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * (cols + 1) + c;
        const b = a + 1;
        const d = a + (cols + 1);
        const e = d + 1;
        // Up-facing winding (+Y): viewed from above, z increases south.
        idx.push(a, d, b, b, d, e);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'river-water';
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = true;
    this.mesh.matrixAutoUpdate = false;
    this.scene.add(this.mesh);
  }

  update(dt, sky) {
    const u = this.uniforms;
    u.uTime.value += dt;
    if (sky) {
      u.uSunDir.value.copy(sky.sunDir);
      const su = sky.material.uniforms;
      u.uSunColor.value.copy(su.uSunColor.value);
      u.uSkyTop.value.copy(su.uTop.value);
      u.uSkyHorizon.value.copy(su.uHorizon.value);
      u.uRain.value = sky.rainAmount;
      u.uNight.value = sky.night;
    }
  }
}
