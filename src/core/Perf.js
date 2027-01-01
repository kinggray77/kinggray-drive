// Performance governor: smoothed frame timing, 1% low tracking, dynamic
// resolution scaling targeting the preset FPS, and conservative adaptive
// preset step-down when a device clearly cannot hold its target.

import { clamp, damp } from '../world/Geo.js';
import { GRAPHICS_PRESETS, PRESET_ORDER } from './Settings.js';

const WINDOW = 120;

export class Perf {
  constructor(settings, rendererWrapper, hooks = {}) {
    this.settings = settings;
    this.renderer = rendererWrapper;
    this.hooks = hooks;
    this.samples = new Float32Array(WINDOW);
    this.filled = 0;
    this.head = 0;
    this.fps = 60;
    this.frameMs = 16.7;
    this.avgMs = 16.7;
    this.p1Ms = 16.7;
    this.minFps = 999;
    this.dynamicScale = 1.0;
    this._evalTimer = 0;
    this._scaleCooldown = 0;
    this._lowStreak = 0;
    this._highStreak = 0;
    this._skipped = 0;
    this.autoAdapt = true;
    this.lastAction = '';
    this.lastActionTime = 0;
    this.fpsSmooth = 60;
    this._calm = 0;
    this.onDowngrade = hooks.onDowngrade || null;
  }

  reset() {
    this.filled = 0; this.head = 0; this._evalTimer = 0; this._scaleCooldown = 0;
    this._lowStreak = 0; this._highStreak = 0; this.minFps = 999;
  }

  resetScale() {
    this.dynamicScale = 1.0;
    this.renderer.setDynamicScale(1.0);
    this._scaleCooldown = 2.5;
    this._lowStreak = 0;
    this._highStreak = 0;
  }

  // dt in seconds of the rendered frame. allowAdaptive lets the governor step
  // the preset down when the device clearly cannot hold its target (disabled
  // in menus so browsing settings never triggers a surprise downgrade).
  update(dt, allowAdaptive = true) {
    if (!(dt > 0)) return;
    if (dt > 0.5) { this.resetScale(); return; } // tab was hidden / huge hitch: don't punish
    const ms = dt * 1000;
    this.samples[this.head] = ms;
    this.head = (this.head + 1) % WINDOW;
    this.filled = Math.min(WINDOW, this.filled + 1);
    this.frameMs = ms;
    this.fps = 1000 / ms;
    this.fpsSmooth = damp(this.fpsSmooth, this.fps, 5, dt);
    this.minFps = Math.min(this.minFps, this.fps);

    // Window statistics.
    let sum = 0, max = 0;
    for (let i = 0; i < this.filled; i++) {
      const v = this.samples[i];
      sum += v;
      if (v > max) max = v;
    }
    this.avgMs = sum / this.filled;
    // 1% low ≈ worst frame in the window (window is small, so max ≈ 1% low).
    this.p1Ms = max;

    const s = this.settings;
    this._evalTimer += dt;
    this._scaleCooldown -= dt;
    if (this._evalTimer < 0.75) return;
    const elapsed = this._evalTimer;
    this._evalTimer = 0;

    if (!s.get('dynamicResolution')) {
      // Still detect persistent heavy overload for the adaptive preset step.
      if (allowAdaptive) this._adaptive(elapsed, ms);
      return;
    }
    const targetFps = s.get('targetFps') || 30;
    const targetMs = 1000 / targetFps;
    const minScale = clamp(s.get('minDynamicScale') ?? 0.75, 0.4, 1.0);
    const cur = this.dynamicScale;
    if (this._scaleCooldown > 0) return;

    let next = cur;
    if (this.avgMs > targetMs * 1.1) {
      // Too slow: scale down proportionally, damped.
      const ratio = targetMs / this.avgMs;
      const step = clamp((1 - ratio) * 1.1, 0.04, 0.1);
      next = Math.max(minScale, cur - step);
      this._lowStreak += elapsed;
      this._highStreak = 0;
    } else if (this.avgMs < targetMs * 0.8 && this.p1Ms < targetMs * 1.25) {
      // Headroom: climb back toward native resolution gradually.
      next = Math.min(1.0, cur + 0.04);
      this._highStreak += elapsed;
      this._lowStreak = 0;
    } else {
      this._lowStreak = Math.max(0, this._lowStreak - elapsed * 0.5);
      this._highStreak = 0;
    }
    if (Math.abs(next - cur) > 0.001) {
      this.dynamicScale = next;
      this.renderer.setDynamicScale(next);
      this._scaleCooldown = next < cur ? 1.6 : 2.4;
      this.lastAction = next < cur ? `Resolution ${Math.round(next * 100)}%` : `Resolution ${Math.round(next * 100)}%`;
      this.lastActionTime = performance.now();
    }
    if (allowAdaptive) this._adaptive(elapsed, this.avgMs);
  }

  _adaptive(elapsed, ms) {
    if (!this.autoAdapt) return;
    const s = this.settings;
    const targetFps = s.get('targetFps') || 30;
    const targetMs = 1000 / targetFps;
    const preset = s.get('qualityPreset');
    const idx = PRESET_ORDER.indexOf(preset);
    if (idx <= 0) return; // never step below Very Low
    const atFloor = this.dynamicScale <= clamp(s.get('minDynamicScale') ?? 0.75, 0.4, 1.0) + 0.02;
    if (ms > targetMs * 1.75 && atFloor) {
      this._lowStreak = (this._lowStreak || 0) + elapsed;
      if (this._lowStreak > 9) {
        this._lowStreak = 0;
        const nextPreset = PRESET_ORDER[idx - 1];
        this.lastAction = `Auto quality → ${GRAPHICS_PRESETS[nextPreset].label}`;
        this.lastActionTime = performance.now();
        if (this.onDowngrade) this.onDowngrade(nextPreset, preset);
      }
    } else if (ms < targetMs * 1.05) {
      this._lowStreak = Math.max(0, (this._lowStreak || 0) - elapsed);
    }
  }

  getHistory() {
    // Oldest → newest frame time (ms).
    const out = new Array(this.filled);
    for (let i = 0; i < this.filled; i++) {
      const idx = (this.head - this.filled + i + WINDOW * 4) % WINDOW;
      out[i] = this.samples[idx];
    }
    return out;
  }

  getStats() {
    const s = this.settings;
    return {
      fps: this.fps, fpsSmooth: this.fpsSmooth, frameMs: this.frameMs, avgMs: this.avgMs, p1Ms: this.p1Ms,
      minFps: this.minFps, dynamicScale: this.dynamicScale, targetFps: s.get('targetFps'),
      preset: s.get('qualityPreset'), lastAction: this.lastAction,
    };
  }
}
