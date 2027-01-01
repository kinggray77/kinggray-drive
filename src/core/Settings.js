// Central settings store: quality presets, user options, persistence.
// Every preset maps to real renderer / world / physics-FX parameters.

const STORAGE_KEY = 'kinggray-drive-settings-v1';

export const GRAPHICS_PRESETS = {
  verylow: {
    label: 'Very Low',
    blurb: 'Built for integrated graphics. Low draw calls, basic shadows, adaptive resolution.',
    renderScale: 0.62, dynamicResolution: true, minDynamicScale: 0.74, targetFps: 30, maxDpr: 2,
    shadowQuality: 1, terrainDetail: 0, viewDistance: 900, vegetationDensity: 0.45, grassDensity: 0,
    textureQuality: 0, reflections: 0, ao: false, antiAliasing: 0, particles: 0.35,
    postProcessing: false, bloom: false, motionBlur: false, msaa: false,
  },
  low: {
    label: 'Low',
    blurb: 'Lighter laptop & older discrete GPUs. More trees, better shadows.',
    renderScale: 0.82, dynamicResolution: true, minDynamicScale: 0.72, targetFps: 40, maxDpr: 2,
    shadowQuality: 2, terrainDetail: 1, viewDistance: 1250, vegetationDensity: 0.65, grassDensity: 0.3,
    textureQuality: 1, reflections: 1, ao: false, antiAliasing: 0, particles: 0.6,
    postProcessing: false, bloom: false, motionBlur: false, msaa: false,
  },
  medium: {
    label: 'Medium',
    blurb: 'Mainstream GPUs. Post-processing, bloom, FXAA and richer forests.',
    renderScale: 0.9, dynamicResolution: true, minDynamicScale: 0.75, targetFps: 60, maxDpr: 2,
    shadowQuality: 2, terrainDetail: 2, viewDistance: 1750, vegetationDensity: 0.82, grassDensity: 0.55,
    textureQuality: 1, reflections: 2, ao: false, antiAliasing: 1, particles: 0.85,
    postProcessing: true, bloom: true, motionBlur: false, msaa: false,
  },
  high: {
    label: 'High',
    blurb: 'Discrete gaming GPUs. SSAO, soft shadows, motion blur and dense scenery.',
    renderScale: 1.0, dynamicResolution: true, minDynamicScale: 0.78, targetFps: 60, maxDpr: 2,
    shadowQuality: 3, terrainDetail: 3, viewDistance: 2400, vegetationDensity: 1.0, grassDensity: 0.85,
    textureQuality: 2, reflections: 2, ao: true, antiAliasing: 1, particles: 1.0,
    postProcessing: true, bloom: true, motionBlur: true, msaa: false,
  },
  ultra: {
    label: 'Ultra',
    blurb: 'Maximum draw distance, terrain resolution, shadows and particles.',
    renderScale: 1.0, dynamicResolution: false, minDynamicScale: 0.85, targetFps: 60, maxDpr: 2,
    shadowQuality: 4, terrainDetail: 4, viewDistance: 3200, vegetationDensity: 1.15, grassDensity: 1.0,
    textureQuality: 2, reflections: 3, ao: true, antiAliasing: 1, particles: 1.25,
    postProcessing: true, bloom: true, motionBlur: true, msaa: false,
  },
};

export const PRESET_ORDER = ['verylow', 'low', 'medium', 'high', 'ultra'];

export const DEFAULTS = {
  // Graphics (filled by preset)
  qualityPreset: 'high',
  autoAdapt: true,
  // World & atmosphere
  timeOfDay: 10.5,
  dayCycle: true,
  cycleSpeed: 1.0,
  weather: 'auto',
  paint: 'copper',
  // Audio
  masterVolume: 0.8,
  engineVolume: 0.8,
  tiresVolume: 0.6,
  ambienceVolume: 0.55,
  uiVolume: 0.5,
  muted: false,
  // Controls / HUD
  cameraMode: 'chase',
  units: 'kmh',
  steeringSensitivity: 1.0,
  gamepadDeadzone: 0.14,
  cameraShake: 1.0,
  invertY: false,
  showHud: true,
  showFps: true,
  showPerf: false,
  hints: true,
  touchControls: 'auto',
};

export const PAINTS = {
  copper: { label: 'Burnished Copper', color: 0xb85f26, accent: '#e08a4a' },
  teal: { label: 'Deep Teal', color: 0x12626c, accent: '#39b4c2' },
  ivory: { label: 'Glacier Ivory', color: 0xd9d4c3, accent: '#f1ecdc' },
  crimson: { label: 'Crimson Lacquer', color: 0x8e1420, accent: '#e0475a' },
};

function graphicsDefaults(presetName) {
  return { ...GRAPHICS_PRESETS[presetName] };
}

export function detectDevicePreset() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return 'verylow';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
    const r = renderer.toLowerCase();
    window.__kgGpuName = renderer;
    if (/intel.*(hd|uhd) graphics (5|6|7|8|9)\d\d\b/.test(r) || /intel.*hd graphics\b/.test(r) || /mali|adreno|powervr|videocore/.test(r)) return 'verylow';
    if (/intel|iris|radeon graphics|vega \d|apple m1\b/.test(r)) return 'low';
    if (/gtx 10|gtx 16|rx 5|rx 6|arc a3|apple m[23]\b/.test(r)) return 'medium';
    if (/rtx|rx 7|rx 9|arc a[57]/.test(r)) return 'high';
    return 'medium';
  } catch (e) {
    return 'verylow';
  }
}

export class Settings {
  constructor() {
    this.listeners = new Set();
    this.values = { ...DEFAULTS, ...graphicsDefaults('high') };
    this.detectedPreset = 'high';
    this.load();
  }

  load() {
    const device = detectDevicePreset();
    this.detectedPreset = device;
    let stored = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) stored = JSON.parse(raw);
    } catch (e) { /* storage unavailable */ }
    if (stored && typeof stored === 'object') {
      // Start from stored preset and clamp compatible keys.
      const preset = GRAPHICS_PRESETS[stored.qualityPreset] ? stored.qualityPreset : device;
      const base = { ...DEFAULTS, ...graphicsDefaults(preset), qualityPreset: preset };
      for (const key of Object.keys(base)) {
        if (key in stored && typeof stored[key] === typeof base[key]) base[key] = stored[key];
      }
      if (stored.qualityPreset && GRAPHICS_PRESETS[stored.qualityPreset]) {
        // Stored preset graphics values win over possibly hand-edited values.
        Object.assign(base, graphicsDefaults(stored.qualityPreset), { qualityPreset: stored.qualityPreset });
        // Preserve explicit user tweaks inside the stored preset.
        for (const key of ['timeOfDay', 'dayCycle', 'cycleSpeed', 'weather', 'paint', 'masterVolume', 'engineVolume',
          'tiresVolume', 'ambienceVolume', 'uiVolume', 'muted', 'cameraMode', 'units', 'steeringSensitivity',
          'gamepadDeadzone', 'cameraShake', 'invertY', 'showHud', 'showFps', 'showPerf', 'hints', 'touchControls', 'autoAdapt']) {
          if (key in stored) base[key] = stored[key];
        }
      }
      this.values = base;
    } else {
      Object.assign(this.values, { ...DEFAULTS, ...graphicsDefaults(device), qualityPreset: device });
    }
    // Always start in a safe, day-time attract state unless user saved preferences.
    return this;
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.values));
    } catch (e) { /* ignore */ }
    if (window.kinggray) window.kinggray.emit && window.kinggray.emit('settings');
  }

  get(key) {
    return this.values[key];
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit(keys) {
    for (const fn of this.listeners) fn(keys, this.values);
  }

  set(key, value) {
    if (this.values[key] === value) return false;
    this.values[key] = value;
    this.save();
    this._emit([key]);
    return true;
  }

  applyPreset(name) {
    if (!GRAPHICS_PRESETS[name]) return;
    const g = graphicsDefaults(name);
    Object.assign(this.values, g, { qualityPreset: name });
    this.save();
    this._emit(Object.keys(g).concat('qualityPreset'));
  }

  setMany(patch) {
    const keys = [];
    for (const [k, v] of Object.entries(patch)) {
      if (this.values[k] !== v) {
        this.values[k] = v;
        keys.push(k);
      }
    }
    if (keys.length) {
      this.save();
      this._emit(keys);
    }
    return keys;
  }

  resetGraphics() {
    this.applyPreset(this.values.qualityPreset);
  }

  resetAll() {
    const device = this.detectedPreset;
    this.values = { ...DEFAULTS, ...graphicsDefaults(device), qualityPreset: device };
    this.save();
    this._emit(Object.keys(this.values));
  }

  exportPreset() {
    const v = this.values;
    return {
      qualityPreset: v.qualityPreset, renderScale: v.renderScale, shadowQuality: v.shadowQuality,
      terrainDetail: v.terrainDetail, viewDistance: v.viewDistance, vegetationDensity: v.vegetationDensity,
      grassDensity: v.grassDensity, particles: v.particles, reflections: v.reflections, ao: v.ao,
      postProcessing: v.postProcessing, antiAliasing: v.antiAliasing, dynamicResolution: v.dynamicResolution,
    };
  }
}
