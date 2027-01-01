// WebGL2 renderer wrapper with real quality tiers, dynamic resolution hooks
// and an optional HDR post-processing chain (SSAO, bloom, radial speed blur, FXAA).

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { SSAOPass } from 'three/examples/jsm/postprocessing/SSAOPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const SpeedBlurShader = {
  uniforms: {
    tDiffuse: { value: null },
    strength: { value: 0.0 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float strength;
    varying vec2 vUv;
    void main() {
      vec2 dir = vUv - vec2(0.5);
      float edge = smoothstep(0.12, 0.75, length(dir));
      float amt = strength * edge;
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      if (amt > 0.002) {
        vec3 acc = col;
        float wsum = 1.0;
        for (int i = 1; i <= 5; i++) {
          float t = float(i) / 5.0;
          vec2 off = dir * amt * 0.085 * t;
          float w = 1.0 - t * 0.72;
          acc += texture2D(tDiffuse, vUv - off).rgb * w;
          wsum += w;
        }
        col = acc / wsum;
      }
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export class Renderer {
  constructor(canvas, settings) {
    this.canvas = canvas;
    this.settings = settings;
    this.listeners = new Set();
    this.dynamicScale = 1.0;
    this.speedBlur = 0;
    this.contextLost = false;

    const ctx = canvas.getContext('webgl2', {
      antialias: false, alpha: false, depth: true, stencil: false,
      powerPreference: 'high-performance', preserveDrawingBuffer: false,
    });
    if (!ctx) throw new Error('WebGL2 is not available in this browser.');

    this.renderer = new THREE.WebGLRenderer({
      canvas, context: ctx, antialias: settings.get('msaa') === true,
      powerPreference: 'high-performance', stencil: false,
    });
    this.gl = this.renderer.getContext();
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.autoClear = true;
    // Info is reset once per presented frame in render() so the numbers include
    // every composer pass instead of just the final quad.
    this.renderer.info.autoReset = false;
    this.renderer.shadowMap.enabled = settings.get('shadowQuality') > 0;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.maxAnisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.width = 1;
    this.height = 1;
    this.cssWidth = 1;
    this.cssHeight = 1;
    this.pixelRatio = 1;
    this.composer = null;
    this.postKey = '';
    this.passes = {};

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    if (window.ResizeObserver) {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(canvas);
    }
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      if (this.onContextLost) this.onContextLost(true);
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      if (this.onContextLost) this.onContextLost(false);
    });

    this.applyQuality();
    this.resize();
  }

  addResizeListener(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  getInfo() {
    return {
      calls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      points: this.renderer.info.render.points,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      programs: this.renderer.info.programs ? this.renderer.info.programs.length : 0,
      width: this.width, height: this.height, pixelRatio: this.pixelRatio,
      gpu: window.__kgGpuName || 'Unknown GPU',
      webgl2: true,
    };
  }

  applyQuality() {
    const s = this.settings;
    const sq = s.get('shadowQuality');
    this.renderer.shadowMap.enabled = sq > 0;
    this.renderer.shadowMap.type = sq >= 3 ? THREE.PCFSoftShadowMap : sq === 2 ? THREE.PCFShadowMap : THREE.BasicShadowMap;
    this.renderer.toneMappingExposure = 1.02;
    this._ensurePost();
    this.resize();
  }

  _postSignature() {
    const s = this.settings;
    return [s.get('postProcessing'), s.get('bloom'), s.get('ao'), s.get('antiAliasing'), s.get('motionBlur')].join('|');
  }

  _wantsPost() {
    const s = this.settings;
    return !!(s.get('postProcessing') || s.get('bloom') || s.get('ao') || s.get('antiAliasing') === 1 || s.get('motionBlur'));
  }

  _ensurePost() {
    // Post passes need the live scene and camera (SSAOPass reads camera.near/far).
    // Defer construction until attachScene() supplies them.
    if (!this.sceneRef || !this.cameraRef) return;
    const sig = this._postSignature();
    if (sig === this.postKey) return;
    this.postKey = sig;
    this.disposePost();
    if (!this._wantsPost()) return;
    const s = this.settings;
    const w = Math.max(2, this.width || 2);
    const h = Math.max(2, this.height || 2);
    const composer = new EffectComposer(this.renderer);
    composer.setPixelRatio(1);
    composer.setSize(w, h);
    const scene = this.sceneRef;
    const camera = this.cameraRef;
    // The main scene/camera may not be assigned yet during construction;
    // rebuild is requested again once Renderer.attachScene is called.
    const renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);
    this.passes = { renderPass };
    const postOn = s.get('postProcessing');
    if (postOn && s.get('ao')) {
      const ssao = new SSAOPass(scene, camera, w, h, 16);
      ssao.kernelRadius = 5.5;
      ssao.minDistance = 0.0006;
      ssao.maxDistance = 0.035;
      ssao.output = SSAOPass.OUTPUT.Default;
      composer.addPass(ssao);
      this.passes.ssao = ssao;
    }
    if (postOn && s.get('bloom')) {
      const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.28, 0.55, 0.86);
      composer.addPass(bloom);
      this.passes.bloom = bloom;
    }
    if (postOn && s.get('motionBlur')) {
      const blur = new ShaderPass(SpeedBlurShader);
      blur.uniforms.strength.value = 0;
      composer.addPass(blur);
      this.passes.blur = blur;
    }
    if (s.get('antiAliasing') === 1) {
      const fxaa = new ShaderPass(FXAAShader);
      fxaa.material.uniforms.resolution.value.set(1 / w, 1 / h);
      composer.addPass(fxaa);
      this.passes.fxaa = fxaa;
    }
    composer.addPass(new OutputPass());
    this.composer = composer;
  }

  attachScene(scene, camera) {
    this.sceneRef = scene;
    this.cameraRef = camera;
    // Force a clean rebuild with valid scene/camera.
    this.postKey = '';
    this.disposePost();
    this._ensurePost();
    this.resize();
  }

  disposePost() {
    if (!this.composer) return;
    for (const pass of this.composer.passes) {
      if (pass.dispose) pass.dispose();
    }
    this.composer.dispose();
    this.composer = null;
    this.passes = {};
  }

  setDynamicScale(scale) {
    if (Math.abs(scale - this.dynamicScale) < 0.004) return;
    this.dynamicScale = scale;
    this.applySize();
  }

  computePixelRatio() {
    const s = this.settings;
    const devDpr = window.devicePixelRatio || 1;
    const dpr = Math.min(devDpr, s.get('maxDpr') || 2);
    const scale = Math.max(0.3, (s.get('renderScale') || 0.8) * this.dynamicScale);
    return Math.max(0.3, Math.min(2.5, dpr * scale));
  }

  resize() {
    const prevW = this.cssWidth, prevH = this.cssHeight;
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(2, Math.round(rect.width || window.innerWidth));
    const cssH = Math.max(2, Math.round(rect.height || window.innerHeight));
    this.cssWidth = cssW;
    this.cssHeight = cssH;
    this.pixelRatio = this.computePixelRatio();
    const sizeChanged = this.applySize();
    // Even when the drawing buffer happens to keep its size (e.g. dynamic
    // resolution just stepped the other way), a CSS aspect change still has to
    // reach listeners such as the camera projection update.
    if (!sizeChanged && (prevW !== cssW || prevH !== cssH)) this._notifyResize();
  }

  _notifyResize() {
    const w = this.width, h = this.height, cssW = this.cssWidth, cssH = this.cssHeight;
    for (const fn of this.listeners) fn(w, h, cssW, cssH, this.pixelRatio);
  }

  applySize() {
    const cssW = this.cssWidth;
    const cssH = this.cssHeight;
    this.pixelRatio = this.computePixelRatio();
    const w = Math.max(2, Math.round(cssW * this.pixelRatio));
    const h = Math.max(2, Math.round(cssH * this.pixelRatio));
    if (this.width !== w || this.height !== h) {
      this.width = w;
      this.height = h;
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(w, h, false);
      if (this.composer) {
        this.composer.setPixelRatio(1);
        this.composer.setSize(w, h);
        for (const key of ['ssao', 'bloom', 'blur', 'fxaa']) {
          const p = this.passes[key];
          if (!p) continue;
          if (p.setSize) p.setSize(w, h);
          if (key === 'fxaa') p.material.uniforms.resolution.value.set(1 / w, 1 / h);
        }
      }
      this._notifyResize();
      return true;
    }
    return false;
  }

  setSpeedBlur(v) {
    this.speedBlur = v;
  }

  render(scene, camera, dt) {
    if (this.contextLost) return;
    this.renderer.info.reset();
    // Lazily rebuild composer if settings changed since last frame.
    const sig = this._postSignature();
    if (sig !== this.postKey) {
      this._ensurePost();
      this.resize();
    }
    if (this.composer) {
      const blur = this.passes.blur;
      if (blur) blur.uniforms.strength.value = this.speedBlur;
      this.composer.render(dt);
    } else {
      this.renderer.render(scene, camera);
    }
  }

  async capture() {
    // Synchronous capture helper (used by debug tools only).
    this.render(this.sceneRef, this.cameraRef, 0.016);
    return this.canvas.toDataURL('image/png');
  }
}
