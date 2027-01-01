// Dynamic sky dome, sun/moon lighting, day–night cycle, weather and rain,
// distance fog, and a lightweight PMREM environment for car paint reflections.

import * as THREE from 'three';

const SKY_VERT = /* glsl */`
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAG = /* glsl */`
  precision highp float;
  varying vec3 vDir;
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform vec3 uCloudLight;
  uniform vec3 uCloudDark;
  uniform float uCloud;
  uniform float uTime;
  uniform float uNight;
  uniform float uSunDisc;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * vnoise(p);
      p = rot * p * 2.03 + vec2(13.1, 7.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    float up = clamp(h, 0.0, 1.0);
    vec3 col = mix(uHorizon, uTop, pow(up, 0.46));
    // Below the horizon, blend into a hazy ground tone.
    col = mix(col, uGround, smoothstep(0.0, -0.22, h));

    // Sun disc, corona and broad scatter.
    float sd = max(dot(d, uSunDir), 0.0);
    float sunVis = 1.0 - uCloud * 0.72;
    vec3 sun = uSunColor * (pow(sd, 900.0) * 7.0 * uSunDisc + pow(sd, 48.0) * 0.42 + pow(sd, 5.0) * 0.12) * sunVis;
    col += sun;

    // Stars fade in at night above the horizon.
    if (uNight > 0.01 && h > 0.03) {
      vec2 suv = d.xz / (h + 0.42) * 42.0;
      vec2 cell = floor(suv);
      vec2 f = fract(suv) - 0.5;
      float hh = hash21(cell);
      vec2 jitter = vec2(hash21(cell + 3.1), hash21(cell + 7.7)) - 0.5;
      float star = smoothstep(0.16, 0.0, length(f - jitter * 0.55)) * step(0.955, hh);
      float twinkle = 0.65 + 0.35 * sin(uTime * 1.7 + hh * 40.0);
      col += vec3(0.72, 0.82, 1.0) * star * twinkle * uNight * smoothstep(0.02, 0.2, h) * 1.1;
    }

    // Layered procedural clouds projected onto the sky dome.
    if (h > 0.012) {
      vec2 cuv = d.xz / (h + 0.17) * 1.2 + vec2(uTime * 0.0045, uTime * 0.0018);
      float n = fbm(cuv);
      float thresh = 1.0 - uCloud * 0.92;
      float cov = smoothstep(thresh - 0.14, thresh + 0.22, n + uCloud * 0.12);
      // Fade clouds out toward the horizon and near zenith projection edges.
      float fade = smoothstep(0.012, 0.14, h);
      float occl = uCloud * 0.92;
      float lit = clamp((n - occl * 0.55) * 2.1 + (1.0 - uCloud) * 0.35, 0.0, 1.0);
      vec3 ccol = mix(uCloudDark, uCloudLight, lit);
      ccol += uSunColor * pow(sd, 8.0) * 0.35 * (1.0 - cov);
      col = mix(col, ccol, cov * fade);
    }

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const WEATHER_TARGETS = {
  clear: { cloud: 0.24, rain: 0.0 },
  cloudy: { cloud: 0.74, rain: 0.0 },
  rain: { cloud: 1.0, rain: 0.85 },
};

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;
const col = (hex) => new THREE.Color(hex);

// Palette keyframes by sun elevation. Colors authored in sRGB hex.
const PALETTE = {
  night: {
    top: col(0x060b1c), horizon: col(0x141d36), ground: col(0x0b1220),
    sun: col(0x9fb6ff), cloudLight: col(0x24304d), cloudDark: col(0x10182b),
    hemiSky: col(0x2a3a66), hemiGround: col(0x0b0f18), sunLight: col(0x94a9e8),
  },
  dawn: {
    top: col(0x233a70), horizon: col(0xf09a5a), ground: col(0x5a4a4a),
    sun: col(0xffb168), cloudLight: col(0xffc79a), cloudDark: col(0x4a4560),
    hemiSky: col(0x8a86b8), hemiGround: col(0x4a3c34), sunLight: col(0xffb070),
  },
  day: {
    top: col(0x2a6cc8), horizon: col(0xbdd9ee), ground: col(0x7d9aa8),
    sun: col(0xfff4dc), cloudLight: col(0xffffff), cloudDark: col(0x9fb2c8),
    hemiSky: col(0xbcd8ff), hemiGround: col(0x5f6a4a), sunLight: col(0xfff1dc),
  },
  overcast: {
    top: col(0x5c6c7e), horizon: col(0x9aa7b3), ground: col(0x6a747c),
    sun: col(0xdfe6ec), cloudLight: col(0xc4ccd4), cloudDark: col(0x66727f),
    hemiSky: col(0xb9c4d0), hemiGround: col(0x555c58), sunLight: col(0xe8eef4),
  },
};

export class Sky {
  constructor(scene, settings) {
    this.scene = scene;
    this.settings = settings;
    this.time = settings.get('timeOfDay');
    this.sunDir = new THREE.Vector3(0.3, 0.8, 0.4).normalize();
    this.daylight = 1;
    this.night = 0;
    this.cloudiness = 0.25;
    this.rainAmount = 0;
    this.rainTarget = 0;
    this.cloudTarget = 0.3;
    this.weatherMode = settings.get('weather') || 'auto';
    this.wetness = 0;
    this._autoTimer = 90;
    this._envTimer = 0;
    this._lastEnvHour = -99;
    this.envMap = null;
    this.envVersion = 0;
    this._c = {
      top: new THREE.Color(), horizon: new THREE.Color(), ground: new THREE.Color(),
      sun: new THREE.Color(), cloudLight: new THREE.Color(), cloudDark: new THREE.Color(),
      hemiSky: new THREE.Color(), hemiGround: new THREE.Color(), sunLight: new THREE.Color(),
      fog: new THREE.Color(),
    };

    // --- Sky dome ------------------------------------------------------------
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTop: { value: new THREE.Color(0x2a6cc8) },
        uHorizon: { value: new THREE.Color(0xbdd9ee) },
        uGround: { value: new THREE.Color(0x7d9aa8) },
        uSunColor: { value: new THREE.Color(0xfff4dc) },
        uSunDir: { value: this.sunDir.clone() },
        uCloudLight: { value: new THREE.Color(0xffffff) },
        uCloudDark: { value: new THREE.Color(0x9fb2c8) },
        uCloud: { value: 0.3 },
        uTime: { value: 0 },
        uNight: { value: 0 },
        uSunDisc: { value: 1 },
      },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 18), this.material);
    this.dome.scale.setScalar(50);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1000;
    this.dome.matrixAutoUpdate = true;
    scene.add(this.dome);

    // --- Lights --------------------------------------------------------------
    this.sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 420;
    this.sun.shadow.bias = -0.00035;
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.camera.left = -60;
    this.sun.shadow.camera.right = 60;
    this.sun.shadow.camera.top = 60;
    this.sun.shadow.camera.bottom = -60;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.moon = new THREE.DirectionalLight(0x8fa8e6, 0.0);
    scene.add(this.moon);
    scene.add(this.moon.target);

    this.hemi = new THREE.HemisphereLight(0xbcd8ff, 0x5f6a4a, 0.85);
    scene.add(this.hemi);
    this.ambient = new THREE.AmbientLight(0xffffff, 0.08);
    scene.add(this.ambient);

    scene.fog = new THREE.Fog(0xbdd9ee, 250, 1000);

    this._pmrem = null;
    this._envScene = null;
    this.shadowDistance = 60;
    this.applyWeatherMode(this.weatherMode, true);
    this.applyQuality();
    this.update(0.016, new THREE.Vector3(-326, 60, 610), new THREE.Vector3(-326, 55, 610), true);
  }

  applyQuality() {
    const s = this.settings;
    const sq = s.get('shadowQuality');
    const mapSizes = [0, 512, 1024, 2048, 2048];
    const dists = [0, 42, 62, 82, 108];
    this.shadowDistance = dists[sq] || 0;
    this.sun.castShadow = sq > 0;
    const size = mapSizes[sq] || 512;
    if (this.sun.shadow.mapSize.x !== size) {
      if (this.sun.shadow.map) {
        this.sun.shadow.map.dispose();
        this.sun.shadow.map = null;
      }
      this.sun.shadow.mapSize.set(size, size);
    }
    const cam = this.sun.shadow.camera;
    const d = Math.max(10, this.shadowDistance);
    cam.left = -d; cam.right = d; cam.top = d; cam.bottom = -d;
    cam.near = 1; cam.far = 360;
    cam.updateProjectionMatrix();
  }

  applyWeatherMode(mode, instant = false) {
    this.weatherMode = mode;
    if (mode === 'auto') {
      this._autoTimer = 70 + Math.random() * 60;
      if (instant) {
        this.cloudTarget = 0.32; this.rainTarget = 0; this.rainAmount = 0; this.cloudiness = 0.3;
        this.wetness = 0;
      }
      return;
    }
    const t = WEATHER_TARGETS[mode] || WEATHER_TARGETS.clear;
    this.cloudTarget = t.cloud;
    this.rainTarget = t.rain;
    if (instant) {
      // A manual weather choice in the settings takes effect immediately,
      // including the wet-road response (the slow ramp is for "Auto" drift).
      this.cloudiness = t.cloud;
      this.rainAmount = t.rain;
      this.wetness = Math.min(1, t.rain * 1.25);
    }
  }

  setTime(hour) {
    this.time = ((hour % 24) + 24) % 24;
  }

  _autoWeather(dt) {
    if (this.weatherMode !== 'auto') return;
    this._autoTimer -= dt;
    if (this._autoTimer <= 0) {
      this._autoTimer = 95 + Math.random() * 80;
      const r = Math.random();
      const next = r < 0.56 ? 'clear' : r < 0.86 ? 'cloudy' : 'rain';
      const t = WEATHER_TARGETS[next];
      this.cloudTarget = t.cloud;
      this.rainTarget = t.rain;
    }
  }

  // Build a tiny gradient environment scene → PMREM cubeUV texture used as the
  // car paint / glass / chrome reflection map.
  refreshEnvironment(renderer) {
    if (!renderer) return;
    const c = this._c;
    try {
      if (this._pmrem) this._pmrem.dispose();
      this._pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new THREE.Scene();
      const geo = new THREE.SphereGeometry(50, 24, 16);
      const pos = geo.attributes.position;
      const colors = new Float32Array(pos.count * 3);
      const top = c.top.clone(), hor = c.horizon.clone(), grd = c.ground.clone();
      const tmp = new THREE.Color();
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i) / 50;
        if (y >= 0) tmp.copy(hor).lerp(top, Math.pow(y, 0.55));
        else tmp.copy(hor).lerp(grd, Math.min(1, -y * 2.5));
        colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false });
      envScene.add(new THREE.Mesh(geo, mat));
      // Sun / bright sky highlight.
      const sunBall = new THREE.Mesh(
        new THREE.SphereGeometry(2.6, 12, 8),
        new THREE.MeshBasicMaterial({ color: new THREE.Color().copy(c.sun).multiplyScalar(5.5 * Math.max(0.15, this.daylight)) })
      );
      sunBall.position.copy(this.sunDir).multiplyScalar(36);
      envScene.add(sunBall);
      const rt = this._pmrem.fromScene(envScene, 0.035, 0.1, 120);
      if (this.envTarget) this.envTarget.dispose();
      this.envMap = rt.texture;
      this.envTarget = rt;
      this.envVersion++;
      geo.dispose(); mat.dispose(); sunBall.geometry.dispose(); sunBall.material.dispose();
      if (this._pmrem) { this._pmrem.dispose(); this._pmrem = null; }
      if (this.onEnvUpdated) this.onEnvUpdated(this.envMap);
    } catch (err) {
      console.warn('Environment map generation failed', err);
    }
  }

  _mixPalette(elev) {
    const c = this._c;
    const dayF = smooth(-0.02, 0.3, elev);
    const dawnF = (1 - smooth(0.0, 0.36, Math.abs(elev - 0.06))) * (1 - this.cloudiness * 0.55);
    const nightF = 1 - smooth(-0.16, 0.06, elev);
    const overF = this.cloudiness;

    const blend = (key, target) => {
      const n = PALETTE.night[key], da = PALETTE.dawn[key], dy = PALETTE.day[key], ov = PALETTE.overcast[key];
      target.copy(n).lerp(da, dawnF).lerp(dy, dayF).lerp(ov, overF * 0.86);
      return target;
    };
    blend('top', c.top); blend('horizon', c.horizon); blend('ground', c.ground);
    blend('sun', c.sun); blend('cloudLight', c.cloudLight); blend('cloudDark', c.cloudDark);
    blend('hemiSky', c.hemiSky); blend('hemiGround', c.hemiGround); blend('sunLight', c.sunLight);
    // Rain desaturates and darkens the whole palette.
    if (overF > 0.78) {
      const rainDim = smooth(0.78, 1.0, overF) * 0.28;
      c.top.multiplyScalar(1 - rainDim); c.horizon.multiplyScalar(1 - rainDim * 0.8);
      c.cloudLight.multiplyScalar(1 - rainDim); c.cloudDark.multiplyScalar(1 - rainDim * 0.6);
    }
    // Night sky should remain readable, not pitch black.
    c.horizon.lerp(c.top, 0.0);
    return { dayF, nightF };
  }

  update(dt, cameraPos, playerPos, force = false) {
    const s = this.settings;
    // --- Time ----------------------------------------------------------------
    if (force) {
      this.time = s.get('timeOfDay');
    } else if (s.get('dayCycle')) {
      this.time = (this.time + dt * (s.get('cycleSpeed') || 1) * (24 / 900)) % 24;
    }

    // --- Weather blending ----------------------------------------------------
    if (!force) {
      this._autoWeather(dt);
      const rate = 1 - Math.exp(-dt * (this.rainTarget > this.rainAmount ? 0.22 : 0.3));
      this.cloudiness = lerp(this.cloudiness, this.cloudTarget, rate * 1.1);
      this.rainAmount = lerp(this.rainAmount, this.rainTarget, rate);
    }
    this.wetness = lerp(this.wetness, Math.min(1, this.rainAmount * 1.25), force ? 1 : 1 - Math.exp(-dt * 0.08));

    // --- Sun position --------------------------------------------------------
    const ang = ((this.time - 6) / 12) * Math.PI;
    const rawY = Math.sin(ang) * 0.98;
    this.sunDir.set(Math.cos(ang), rawY, 0.42 + Math.sin(ang) * 0.22).normalize();
    const elev = this.sunDir.y;
    const { dayF, nightF } = this._mixPalette(elev);
    const c = this._c;
    this.daylight = dayF;
    this.night = Math.max(nightF, 1 - smooth(-0.04, 0.12, elev));

    // --- Sky uniforms --------------------------------------------------------
    const u = this.material.uniforms;
    u.uTop.value.copy(c.top);
    u.uHorizon.value.copy(c.horizon);
    u.uGround.value.copy(c.ground);
    u.uSunColor.value.copy(c.sun).multiplyScalar(0.55 + 0.6 * dayF + 0.4 * nightF);
    u.uSunDir.value.copy(this.sunDir);
    u.uCloudLight.value.copy(c.cloudLight);
    u.uCloudDark.value.copy(c.cloudDark);
    u.uCloud.value = Math.min(1.08, 0.34 + (this.cloudiness - 0.24) * 0.94);
    u.uTime.value += dt;
    u.uNight.value = nightF;
    u.uSunDisc.value = smooth(-0.06, 0.03, elev) * (1 - this.cloudiness * 0.5) + nightF * 0.55;
    this.dome.position.copy(cameraPos);

    // --- Lights --------------------------------------------------------------
    const sunStrength = smooth(-0.03, 0.2, elev);
    const cloudDim = 1 - this.cloudiness * 0.52 - Math.max(0, this.rainAmount) * 0.2;
    this.sun.color.copy(c.sunLight);
    this.sun.intensity = 3.0 * sunStrength * cloudDim;
    this.sun.position.copy(playerPos).addScaledVector(this.sunDir, 140);
    this.sun.target.position.copy(playerPos);
    this.sun.target.updateMatrixWorld();

    this.moon.position.copy(playerPos).addScaledVector(this.sunDir, -140);
    this.moon.target.position.copy(playerPos);
    this.moon.target.updateMatrixWorld();
    this.moon.intensity = 0.34 * nightF * (1 - this.cloudiness * 0.6);

    this.hemi.color.copy(c.hemiSky);
    this.hemi.groundColor.copy(c.hemiGround);
    this.hemi.intensity = 0.38 + 0.62 * dayF * (1 - this.cloudiness * 0.22) + 0.1 * nightF;
    this.ambient.intensity = 0.06 + 0.08 * (1 - dayF);

    // --- Fog -----------------------------------------------------------------
    const view = s.get('viewDistance') || 1000;
    const fog = this.scene.fog;
    c.fog.copy(c.horizon).lerp(c.ground, 0.08);
    const weatherFog = 1 - this.rainAmount * 0.3 - Math.max(0, this.cloudiness - 0.6) * 0.22;
    fog.color.copy(c.fog);
    fog.near = view * 0.2 * weatherFog;
    fog.far = view * weatherFog;

    // --- Reflections (throttled environment rebuild) -------------------------
    if (this._envRenderer) {
      const refl = s.get('reflections');
      const intervals = [150, 30, 12, 6];
      const interval = intervals[Math.min(3, refl)];
      this._envTimer -= dt;
      const hourDelta = Math.abs(this.time - this._lastEnvHour);
      const needsByTime = hourDelta > 0.35 || (this.time < this._lastEnvHour - 12);
      if (force || !this.envMap || this._envTimer <= 0 || (needsByTime && refl > 0)) {
        this._envTimer = interval;
        this._lastEnvHour = this.time;
        this.refreshEnvironment(this._envRenderer);
      }
    }
  }

  // Called by Game once the renderer exists.
  bindRenderer(renderer) {
    this._envRenderer = renderer;
    this._envTimer = 0;
  }
}
