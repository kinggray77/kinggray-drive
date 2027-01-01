// Fully procedural WebAudio soundscape: RPM-reactive V6-style engine with
// intake, gear-shift cuts and exhaust crackle; tyre scrub, off-road rumble,
// wind, river/off-road splash, rain, ambience with daytime birds and UI tones.
// No audio files — everything is synthesized in the browser.

import { clamp, damp } from '../world/Geo.js';

const TS = 0.035;

export class AudioEngine {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.ready = false;
    this._shiftHold = 0;
    this._fadeHold = 0;
    this._prevThrottle = 0;
    this._birdTimer = 3;
    this._throttleS = 0;
    this._sputter = 0;
    this._kmh = 0;
    this._lastGear = 1;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC({ latencyHint: 'interactive' });
      this._buildGraph();
      this.ready = true;
      this._applyVolumes(true);
    } catch (err) {
      console.warn('Audio unavailable', err);
      this.ctx = null;
    }
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  _noiseBuffer() {
    const ctx = this.ctx;
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099;
      b1 = 0.963 * b1 + w * 0.2965;
      b2 = 0.57 * b2 + w * 1.0526;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.32;
    }
    return buf;
  }

  _noiseSrc() {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    return src;
  }

  _buildGraph() {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    this.noiseBuf = this._noiseBuffer();

    this.master = ctx.createGain();
    this.master.gain.value = 0.0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 22;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    this.master.connect(comp);
    comp.connect(ctx.destination);
    this.master.gain.setTargetAtTime(1, now, 0.15);

    // --- Bus structure -------------------------------------------------------
    this.buses = {};
    for (const name of ['engine', 'tires', 'ambience', 'ui']) {
      const g = ctx.createGain();
      g.gain.value = 1;
      g.connect(this.master);
      this.buses[name] = g;
    }

    // --- Engine: oscillators → waveshaper → lowpass → gain --------------------
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0.0001;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 600;
    this.engineFilter.Q.value = 2.4;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = (i / 1023) * 2 - 1;
      curve[i] = Math.tanh(x * 2.6) * 0.9;
    }
    shaper.curve = curve;
    shaper.oversample = '2x';
    const enginePre = ctx.createGain();
    enginePre.gain.value = 0.42;
    enginePre.connect(shaper);
    shaper.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.buses.engine);

    this.osc = {};
    const mkOsc = (name, type, gain, detune = 0) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = 80;
      o.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g);
      g.connect(enginePre);
      o.start(now);
      this.osc[name] = { o, g };
    };
    mkOsc('main', 'sawtooth', 0.55);
    mkOsc('sub', 'square', 0.42, -4);
    mkOsc('upper', 'sawtooth', 0.26, 7);
    mkOsc('scream', 'triangle', 0.3, 3);

    // Intake / induction noise (bandpass tracks rpm).
    this.intakeFilter = ctx.createBiquadFilter();
    this.intakeFilter.type = 'bandpass';
    this.intakeFilter.frequency.value = 500;
    this.intakeFilter.Q.value = 1.3;
    this.intakeGain = ctx.createGain();
    this.intakeGain.gain.value = 0.0001;
    const intakeSrc = this._noiseSrc();
    intakeSrc.connect(this.intakeFilter);
    this.intakeFilter.connect(this.intakeGain);
    this.intakeGain.connect(this.buses.engine);
    intakeSrc.start(now);

    // --- Tyres: scrub (bandpass noise) & off-road rumble (lowpass noise) ------
    this.scrubFilter = ctx.createBiquadFilter();
    this.scrubFilter.type = 'bandpass';
    this.scrubFilter.frequency.value = 950;
    this.scrubFilter.Q.value = 2.2;
    this.scrubGain = ctx.createGain();
    this.scrubGain.gain.value = 0.0001;
    const scrubSrc = this._noiseSrc();
    scrubSrc.connect(this.scrubFilter);
    this.scrubFilter.connect(this.scrubGain);
    this.scrubGain.connect(this.buses.tires);
    scrubSrc.start(now);

    this.rumbleFilter = ctx.createBiquadFilter();
    this.rumbleFilter.type = 'lowpass';
    this.rumbleFilter.frequency.value = 190;
    this.rumbleFilter.Q.value = 0.9;
    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0.0001;
    const rumbleSrc = this._noiseSrc();
    rumbleSrc.connect(this.rumbleFilter);
    this.rumbleFilter.connect(this.rumbleGain);
    this.rumbleGain.connect(this.buses.tires);
    rumbleSrc.start(now);

    // Wind rush.
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 480;
    this.windFilter.Q.value = 0.65;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.0001;
    const windSrc = this._noiseSrc();
    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.buses.ambience);
    windSrc.start(now);

    // Rain bed.
    this.rainFilter = ctx.createBiquadFilter();
    this.rainFilter.type = 'highpass';
    this.rainFilter.frequency.value = 1500;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0.0001;
    const rainSrc = this._noiseSrc();
    rainSrc.connect(this.rainFilter);
    this.rainFilter.connect(this.rainGain);
    this.rainGain.connect(this.buses.ambience);
    rainSrc.start(now);

    // Breeze / valley air.
    this.breezeFilter = ctx.createBiquadFilter();
    this.breezeFilter.type = 'bandpass';
    this.breezeFilter.frequency.value = 380;
    this.breezeFilter.Q.value = 0.45;
    this.breezeGain = ctx.createGain();
    this.breezeGain.gain.value = 0.0001;
    const breezeSrc = this._noiseSrc();
    breezeSrc.connect(this.breezeFilter);
    this.breezeFilter.connect(this.breezeGain);
    this.breezeGain.connect(this.buses.ambience);
    breezeSrc.start(now);

    // Water rush (ford/river).
    this.waterFilter = ctx.createBiquadFilter();
    this.waterFilter.type = 'bandpass';
    this.waterFilter.frequency.value = 1100;
    this.waterFilter.Q.value = 0.8;
    this.waterGain = ctx.createGain();
    this.waterGain.gain.value = 0.0001;
    const waterSrc = this._noiseSrc();
    waterSrc.connect(this.waterFilter);
    this.waterFilter.connect(this.waterGain);
    this.waterGain.connect(this.buses.tires);
    waterSrc.start(now);
  }

  _applyVolumes(instant = false) {
    if (!this.ready) return;
    const s = this.settings;
    const now = this.ctx.currentTime;
    const muted = s.get('muted') ? 0 : 1;
    const master = clamp(s.get('masterVolume') ?? 0.8, 0, 1) * muted;
    const set = (g, v) => {
      if (instant) g.gain.setValueAtTime(v, now);
      else g.gain.setTargetAtTime(v, now, 0.08);
    };
    set(this.master, master);
    set(this.buses.engine, clamp(s.get('engineVolume') ?? 0.8, 0, 1));
    set(this.buses.tires, clamp(s.get('tiresVolume') ?? 0.6, 0, 1));
    set(this.buses.ambience, clamp(s.get('ambienceVolume') ?? 0.55, 0, 1));
    set(this.buses.ui, clamp(s.get('uiVolume') ?? 0.5, 0, 1));
  }

  refreshVolumes() {
    this._applyVolumes(false);
  }

  setParam(param, value, tc = TS) {
    try {
      param.setTargetAtTime(value, this.ctx.currentTime, tc);
    } catch (e) { /* param not available */ }
  }

  // Short UI tone.
  ui(type = 'click') {
    if (!this.ready) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const play = (freq, t0, dur, vol, wave = 'sine', slideTo = null) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = wave;
      o.frequency.setValueAtTime(freq, now + t0);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, now + t0 + dur);
      g.gain.setValueAtTime(0.0001, now + t0);
      g.gain.exponentialRampToValueAtTime(vol, now + t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, now + t0 + dur);
      o.connect(g); g.connect(this.buses.ui);
      o.start(now + t0); o.stop(now + t0 + dur + 0.03);
    };
    if (type === 'click') play(680, 0, 0.07, 0.16, 'triangle', 420);
    else if (type === 'back') play(420, 0, 0.08, 0.13, 'triangle', 300);
    else if (type === 'start') {
      play(330, 0, 0.16, 0.2, 'sawtooth', 660);
      play(495, 0.09, 0.22, 0.18, 'triangle', 990);
    } else if (type === 'discover') {
      play(523.25, 0, 0.28, 0.2, 'triangle');
      play(659.25, 0.11, 0.3, 0.18, 'triangle');
      play(783.99, 0.22, 0.42, 0.2, 'sine');
      play(1046.5, 0.33, 0.55, 0.16, 'sine');
    } else if (type === 'shift') {
      play(120, 0, 0.1, 0.2, 'sine', 65);
    } else if (type === 'error') {
      play(220, 0, 0.16, 0.15, 'square', 150);
    }
  }

  shift() {
    if (!this.ready) return;
    this._shiftHold = 0.22;
    this.ui('shift');
  }

  collision(impact = 3) {
    if (!this.ready) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const k = clamp(impact / 8, 0.15, 1);
    // Low thump.
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(110, now);
    o.frequency.exponentialRampToValueAtTime(38, now + 0.22);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.5 * k, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
    o.connect(g); g.connect(this.buses.tires);
    o.start(now); o.stop(now + 0.34);
    // Crunch noise.
    const src = this._noiseSrc();
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 420 + k * 500; f.Q.value = 0.8;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.exponentialRampToValueAtTime(0.42 * k, now + 0.006);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    src.connect(f); f.connect(ng); ng.connect(this.buses.tires);
    src.start(now); src.stop(now + 0.3);
  }

  _bird() {
    const ctx = this.ctx, now = ctx.currentTime;
    const n = 2 + Math.floor(Math.random() * 3);
    const base = 2400 + Math.random() * 1400;
    for (let i = 0; i < n; i++) {
      const t0 = now + i * (0.11 + Math.random() * 0.06);
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      const f0 = base + Math.random() * 500;
      o.frequency.setValueAtTime(f0, t0);
      o.frequency.exponentialRampToValueAtTime(f0 * (1.25 + Math.random() * 0.3), t0 + 0.06);
      o.frequency.exponentialRampToValueAtTime(f0 * 0.9, t0 + 0.13);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.03 + Math.random() * 0.025, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.15);
      o.connect(g); g.connect(this.buses.ambience);
      o.start(t0); o.stop(t0 + 0.2);
    }
  }

  _pop() {
    const ctx = this.ctx, now = ctx.currentTime;
    const src = this._noiseSrc();
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 240 + Math.random() * 180; f.Q.value = 1.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.26, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    src.connect(f); f.connect(g); g.connect(this.buses.engine);
    src.start(now); src.stop(now + 0.11);
  }

  update(dt, physics, sky, opts = {}) {
    if (!this.ready || !physics) return;
    const ctx = this.ctx;
    this._applyVolumes(false);
    const p = physics;
    const speed = p.speed;
    const rpm = clamp(p.rpm, 800, 8200);
    const rpmN = clamp((rpm - 900) / 6900, 0, 1.08);
    const thr = clamp(opts.throttle ?? p.throttle, 0, 1);
    this._throttleS = damp(this._throttleS, thr, 8, dt);
    const hold = this._shiftHold > 0 ? 1 : 0;
    this._shiftHold = Math.max(0, this._shiftHold - dt);
    const inCabin = opts.cameraMode === 'cockpit' || opts.cameraMode === 'hood';
    const menuMute = opts.attract ? 0.25 : 1;

    // Ignition cut: engine goes quiet for a moment on full throttle upshifts.
    const active = (opts.attract || opts.paused) ? 0.0 : 1;
    if (opts.paused || opts.attract) {
      // Gentle idle only (attract) or silence (paused).
      const idleF = 46;
      const g = opts.attract ? 0.05 : 0.0;
      this.setParam(this.engineGain.gain, g, 0.12);
      for (const k of ['main', 'sub', 'upper', 'scream']) this.setParam(this.osc[k].o.frequency, idleF * (k === 'sub' ? 0.5 : k === 'upper' ? 2 : k === 'scream' ? 4 : 1), 0.12);
      this.setParam(this.engineFilter.frequency, 280, 0.12);
      this.setParam(this.intakeGain.gain, 0.0001, 0.12);
      this.setParam(this.scrubGain.gain, 0.0001, 0.1);
      this.setParam(this.rumbleGain.gain, 0.0001, 0.1);
      this.setParam(this.windGain.gain, 0.0001, 0.1);
      this.setParam(this.waterGain.gain, 0.0001, 0.1);
      this._ambient(dt, sky, 0.6);
      return;
    }

    // --- Engine pitch & timbre ------------------------------------------------
    const fire = (rpm / 60) * 6; // 95 Hz idle → ~780 Hz at redline
    const shiftDip = hold ? 0.45 : 1;
    this.setParam(this.osc.main.o.frequency, fire, 0.025);
    this.setParam(this.osc.sub.o.frequency, fire * 0.5, 0.025);
    this.setParam(this.osc.upper.o.frequency, fire * 2.004, 0.025);
    this.setParam(this.osc.scream.o.frequency, fire * 4.01, 0.025);
    // Harmonic mix opens up with revs and load.
    this.setParam(this.osc.sub.g.gain, 0.46 - rpmN * 0.16, 0.05);
    this.setParam(this.osc.upper.g.gain, 0.1 + rpmN * 0.36 + this._throttleS * 0.12, 0.05);
    this.setParam(this.osc.scream.g.gain, rpmN * 0.2 * (0.4 + this._throttleS * 0.6), 0.05);

    const cabinMuffle = inCabin ? 0.72 : 1;
    const cutoff = (360 + rpmN * 2950 + this._throttleS * 1100) * cabinMuffle * shiftDip;
    this.setParam(this.engineFilter.frequency, cutoff, 0.035);
    this.setParam(this.engineFilter.Q, 1.8 + rpmN * 2.2, 0.05);
    const vol = (0.075 + rpmN * 0.13 + this._throttleS * 0.13) * active * (hold ? 0.28 : 1) * (inCabin ? 0.82 : 1) * menuMute;
    this.setParam(this.engineGain.gain, vol, hold ? 0.018 : 0.05);

    // Intake roar.
    this.setParam(this.intakeFilter.frequency, 380 + rpmN * 1500 + this._throttleS * 400, 0.04);
    this.setParam(this.intakeGain.gain, (0.02 + this._throttleS * 0.11 * (0.4 + rpmN)) * active * (hold ? 0.3 : 1), 0.04);

    // Exhaust crackle on throttle lift at high revs.
    if (this._prevThrottle > 0.6 && thr < 0.12 && rpmN > 0.45 && Math.random() < dt * 6) {
      this._pop();
      if (Math.random() < 0.4) setTimeout(() => { if (this.ready) this._pop(); }, 70 + Math.random() * 60);
    }
    this._prevThrottle = thr;

    // --- Tyres ----------------------------------------------------------------
    const slip = clamp(Math.max(p.wheelSlipRear * 0.85, p.lateralSlipRear * 0.9, p.wheelSlipFront * 0.8, p.handbrake && speed > 2 ? 0.7 : 0), 0, 1.6);
    const scrub = slip > 0.2 && (p.onRoad || p.surface === 'gravel' || p.surface === 'dirt') ? clamp((slip - 0.15) * 1.2, 0, 1) : 0;
    const speedK = clamp(speed / 55, 0, 1.3);
    this.setParam(this.scrubFilter.frequency, 700 + speedK * 700 + slip * 350, 0.05);
    this.setParam(this.scrubGain.gain, (scrub * 0.34 + (p.braking && p.onRoad ? 0.04 : 0)) * active, 0.035);

    const offroad = !p.onRoad && !p.inWater && speed > 0.5;
    const rough = p.surfaceInfo.rough;
    const rumble = offroad ? clamp(speed / 28, 0, 1) * (0.12 + rough * 0.24) : (p.onRoad ? clamp(speed / 80, 0, 1) * 0.025 : 0);
    this.setParam(this.rumbleFilter.frequency, 120 + rough * 160 + speedK * 60, 0.06);
    this.setParam(this.rumbleGain.gain, rumble * active, 0.05);

    // Water rush / wading.
    this.setParam(this.waterGain.gain, (p.inWater || p._waterF ? 0.22 + clamp(speed / 25, 0, 1) * 0.2 : 0) * active, 0.08);

    // --- Wind & ambience -------------------------------------------------------
    const wind = clamp((speed / 62) ** 2 * 0.22, 0, 0.3) * active * (inCabin ? 0.6 : 1);
    this.setParam(this.windFilter.frequency, 360 + speedK * 780, 0.08);
    this.setParam(this.windGain.gain, wind, 0.1);
    this._ambient(dt, sky, 1.0);
  }

  _ambient(dt, sky, level) {
    const day = sky ? sky.daylight : 1;
    const rain = sky ? clamp(sky.rainAmount, 0, 1) : 0;
    const night = sky ? sky.night : 0;
    this._birdTimer -= dt;
    const breeze = (0.035 + 0.02 * Math.sin(performance.now() * 0.0003)) * (1 - rain * 0.5) * (1 - sky?.night * 0.4);
    this.setParam(this.breezeGain.gain, breeze * level, 0.3);
    this.setParam(this.rainGain.gain, rain * 0.2 * level, 0.2);
    if (this.ctx && this._birdTimer <= 0) {
      this._birdTimer = 2.5 + Math.random() * 6.5;
      if (day > 0.45 && rain < 0.3 && level > 0.2) this._bird();
    }
  }
}
