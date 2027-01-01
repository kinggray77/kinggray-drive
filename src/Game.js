// KINGGRAY DRIVE — game orchestrator.
// Owns the fixed-step simulation loop, state machine (loading → menu →
// playing ⇄ paused), wiring between the world, vehicle, camera, FX, audio,
// performance governor and interface, plus the debug API (window.kinggray).

import * as THREE from 'three';
import { Settings, GRAPHICS_PRESETS } from './core/Settings.js';
import { Input } from './core/Input.js';
import { Perf } from './core/Perf.js';
import { Renderer } from './render/Renderer.js';
import { World } from './world/World.js';
import { VehiclePhysics } from './vehicle/VehiclePhysics.js';
import { CarModel } from './vehicle/CarModel.js';
import { CameraRig, CAMERA_MODES } from './vehicle/CameraRig.js';
import { Effects } from './fx/Effects.js';
import { AudioEngine } from './audio/AudioEngine.js';
import { Ui } from './ui/Ui.js';
import { clamp } from './world/Geo.js';
import { POIS, fieldAt, DISTRICT, VILLAGE } from './world/WorldLayout.js';

const PHYS_STEP = 1 / 120;
const MAX_STEPS = 9;
const POI_STORAGE_KEY = 'kinggray-drive-pois-v1';

const GRAPHICS_KEYS = [
  'qualityPreset', 'renderScale', 'dynamicResolution', 'minDynamicScale', 'targetFps', 'maxDpr',
  'shadowQuality', 'terrainDetail', 'viewDistance', 'vegetationDensity', 'grassDensity',
  'textureQuality', 'reflections', 'particles', 'postProcessing', 'bloom', 'ao', 'motionBlur',
  'antiAliasing', 'msaa',
];
const GRAPHICS_KEY_SET = new Set(GRAPHICS_KEYS);
const AUDIO_KEYS = new Set(['masterVolume', 'engineVolume', 'tiresVolume', 'ambienceVolume', 'uiVolume', 'muted']);

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.state = 'boot';

    // --- Settings & audio -----------------------------------------------------
    this.settings = new Settings();
    this.audio = new AudioEngine(this.settings);

    // --- Interface -------------------------------------------------------------
    this.ui = new Ui(this.settings, this.audio, {
      onPlay: () => this.startGame(),
      onResume: () => this.resume(),
      onResetCar: () => this.recoverCar(true),
      onMainMenu: () => this.toMainMenu(),
      onModalOpen: () => { /* attract / pause keep rendering as needed */ },
      onModalClose: () => this._onModalClose(),
      onTouch: (state) => { this.input?.setTouch(state); },
      onHudAction: (action) => { this.input?.queueAction(action); },
    });

    // --- Renderer, scene, camera ----------------------------------------------
    this.renderer = new Renderer(canvas, this.settings);
    this.scene = new THREE.Scene();
    this.scene.name = 'aurelia-valley';
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / Math.max(1, window.innerHeight), 0.12, 5200);
    this.camera.position.set(-326, 56, 612);
    this.renderer.attachScene(this.scene, this.camera);
    this.renderer.addResizeListener((w, h, cssW, cssH) => {
      // Keep the projection in step with the CSS viewport when the window or
      // fullscreen state changes (the drawing buffer itself may be scaled).
      const aspect = cssW / Math.max(1, cssH);
      if (Math.abs(this.camera.aspect - aspect) > 1e-4) {
        this.camera.aspect = aspect;
        this.camera.updateProjectionMatrix();
      }
      this._needsRender = true;
    });
    this.renderer.onContextLost = (lost) => {
      if (lost) this.ui.toast('Graphics context lost', 'Waiting for the GPU to recover…', 'warn', 5000, 'Graphics');
      else { this.renderer.attachScene(this.scene, this.camera); this._needsRender = true; }
    };

    // --- Input & world ----------------------------------------------------------
    this.input = new Input(this.settings);
    this.input.attach(window);
    this.input.onGamepadChange = (connected, id) => {
      if (this.state === 'loading' || this.state === 'boot') return;
      const name = (id || '').replace(/\s*\(.*?\)\s*/g, ' ').replace(/STANDARD GAMEPAD Vendor: [0-9a-f]+ Product: [0-9a-f]+/i, '').trim().slice(0, 42);
      this.ui.toast(connected ? 'Gamepad connected' : 'Gamepad disconnected', connected ? (name || 'Xbox-compatible controller') : 'Keyboard controls active', 'teal', 2600, 'Input');
    };

    // Touch UI: enabled automatically on touch-first devices (coarse pointer /
    // no hover), and switched on the first time the screen is touched on hybrid
    // devices. The Controls settings can force it On or Off at any time.
    this._touchSeen = false;
    this._touchMode = false;
    const markTouch = (e) => {
      if (e && e.type === 'pointerdown' && e.pointerType !== 'touch') return;
      if (this._touchSeen) return;
      this._touchSeen = true;
      this._updateTouchMode();
    };
    window.addEventListener('pointerdown', markTouch, { passive: true, capture: true });
    window.addEventListener('touchstart', markTouch, { passive: true, capture: true });
    this._updateTouchMode();

    this.world = new World(this.scene, this.settings, this.renderer);

    // --- Vehicle ------------------------------------------------------------------
    const start = this.world.getStartPose();
    this.physics = new VehiclePhysics(this.world.sampler, { x: start.x, z: start.z, y: start.y, yaw: start.yaw });
    this.carModel = new CarModel(this.settings, this.scene);
    this.carModel.setPaint(this.settings.get('paint'));
    this.cameraRig = new CameraRig(this.camera, this.world.sampler, this.settings);

    // --- FX, performance ----------------------------------------------------------
    this.effects = new Effects(this.scene, this.settings, this.renderer);
    this.perf = new Perf(this.settings, this.renderer, {
      onDowngrade: (next, prev) => this._onAutoDowngrade(next, prev),
    });
    this.perf.autoAdapt = this.settings.get('autoAdapt') !== false;

    // --- Runtime state ------------------------------------------------------------
    this._acc = 0;
    this._last = performance.now();
    this._raf = null;
    this._playerPos = new THREE.Vector3(this.physics.x, this.physics.y, this.physics.z);
    this._hudTimer = 0;
    this._mapTimer = 0;
    this._discTimer = 0.4;
    this._clockTimer = 0.5;
    this._perfUiTimer = 0;
    this._needsRender = true;
    this._frameCount = 0;
    this._loadingError = null;
    this.discovered = this._loadDiscovered();
    this._frame = this._frame.bind(this);

    // --- Event wiring -------------------------------------------------------------
    this.settings.onChange((keys) => this._onSettingsChange(keys));
    this._onKeyDown = (e) => this._handleGlobalKey(e);
    window.addEventListener('keydown', this._onKeyDown);
    this._onPointerUnlock = () => { this.audio.unlock(); };
    window.addEventListener('pointerdown', this._onPointerUnlock, { passive: true });
    window.addEventListener('keydown', this._onPointerUnlock);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.pause();
    });

    this.world.onEnvUpdated = (tex) => { this.carModel.setEnvMap(tex); };
    this._installDebugApi();
  }

  // ===========================================================================
  // Loading
  // ===========================================================================
  async init() {
    this.state = 'loading';
    const startPose = this.world.getStartPose();
    this.ui.setLoading('Starting engine', 0.02);
    this.ui.setScreen('loading');
    await nextFrame();
    await delay(30);

    const camTarget = new THREE.Vector3(startPose.x, startPose.y + 2.2, startPose.z + 2);
    const progress = (label, frac) => {
      this.ui.setLoading(label, 0.03 + clamp(frac, 0, 1) * 0.87);
    };
    try {
      await this.world.buildInitial(progress, camTarget);
    } catch (err) {
      this._loadingError = err;
      console.error('World build failed', err);
      this.ui.setLoading('Failed to build world', 1);
      throw err;
    }

    this.ui.setLoading('Preparing Kestrel Vanta GT', 0.92);
    await nextFrame();
    this.carModel.setEnvMap(this.world.sky.envMap);
    this.carModel.applyQuality(this.settings.get('qualityPreset'));
    this.effects.applyQuality();
    await delay(10);

    // Re-seat the car exactly on its spawn point.
    this.physics.reset(startPose.x, startPose.z, startPose.y, startPose.yaw);
    this.world._colPos.x = 1e9;
    this.world.update(0, this.camera, this._playerPos.set(this.physics.x, this.physics.y, this.physics.z));

    this.ui.setLoading('Ready', 1);
    await nextFrame();

    // HUD helpers need the generated road data.
    this.ui.initMinimap(this.world.roads, POIS);
    this.ui.drawMinimap(this.physics.x, this.physics.z, this.physics.yaw, this.discovered);
    this._syncUiInfo();

    // Place attract camera and render the first menu frame.
    this.cameraRig.attractAngle = this.physics.yaw + 0.82;
    this.cameraRig.initialized = false;
    this.cameraRig.update(0.016, this.physics, this.carModel, { attract: true });
    this.world.update(0.016, this.camera, this._playerPos.set(this.physics.x, this.physics.y, this.physics.z));
    this.carModel.update(0.016, this.physics, {});
    this._updateCarLights();
    this.renderer.render(this.scene, this.camera, 0.016);
    await nextFrame();

    this.state = 'menu';
    this.ui.setScreen('menu');
    this.perf.reset();
    this.perf.resetScale();
    this._last = performance.now();
    this._acc = 0;
    this._raf = requestAnimationFrame(this._frame);
    return this;
  }

  _syncUiInfo() {
    // The loading screen's GPU line and the performance overlay read the
    // detected adapter name from window.__kgGpuName directly.
    if (this.ui) this.ui.setPresetState();
  }

  _updateTouchMode() {
    const pref = this.settings.get('touchControls') || 'auto';
    let on = pref === 'on';
    if (pref === 'auto') {
      const mm = (q) => (typeof window.matchMedia === 'function' ? window.matchMedia(q).matches : false);
      on = this._touchSeen || mm('(pointer: coarse)') || ((navigator.maxTouchPoints || 0) > 0 && mm('(hover: none)'));
    }
    if (on !== this._touchMode) {
      this._touchMode = on;
      this.ui.setTouchMode(on);
      if (!on) this.input.clearTouch();
    }
  }

  // ===========================================================================
  // State transitions
  // ===========================================================================
  startGame() {
    if (this.state !== 'menu') return;
    if (this.ui.modalOpen) this.ui.closeSettings();
    this.audio.unlock();
    this.audio.ui('start');
    this._persistClock(false);
    this.state = 'playing';
    this.input.clearActions();
    this.input.clearTouch();
    this.ui.resetTouchControls();
    this._acc = 0;
    this._hudTimer = 0; this._mapTimer = 0; this._discTimer = 0.5; this._clockTimer = 0.5; this._perfUiTimer = 0;
    this.cameraRig.snap(this.physics, this.carModel);
    this._playerPos.set(this.physics.x, this.physics.y, this.physics.z);
    this.world._colPos.x = 1e9;
    this.world.update(0, this.camera, this._playerPos);
    this.perf.reset();
    this.perf.resetScale();
    this.ui.setScreen('playing');
    this._hudTimer = 0;
    this._updateHud(0);
    this.ui.drawMinimap(this.physics.x, this.physics.z, this.physics.yaw, this.discovered);
    this.ui.toast('Aurelia Valley', 'Kestrel Vanta GT · Kingsway Loop', 'teal', 4200, 'Welcome');
    this._last = performance.now();
  }

  pause() {
    if (this.state !== 'playing') return;
    this._persistClock(true);
    this.state = 'paused';
    this.input.clearActions();
    this.input.clearTouch();
    this.ui.resetTouchControls();
    const info = this._locationInfo(this.physics);
    this.ui.setPauseLocation(`${info.location} · ${info.area}`);
    this.ui.setScreen('paused');
    this._needsRender = true;
  }

  resume() {
    if (this.state !== 'paused') return;
    if (this.ui.modalOpen) this.ui.closeSettings();
    this.state = 'playing';
    this.input.clearActions();
    this.input.clearTouch();
    this.ui.resetTouchControls();
    this._acc = 0;
    this._last = performance.now();
    this.ui.setScreen('playing');
    this._hudTimer = 0; this._mapTimer = 0;
    this._updateHud(0);
    this.ui.drawMinimap(this.physics.x, this.physics.z, this.physics.yaw, this.discovered);
  }

  toMainMenu() {
    if (this.state !== 'paused' && this.state !== 'playing') return;
    if (this.ui.modalOpen) this.ui.closeSettings();
    this._persistClock(true);
    this._resetCarToStart();
    this.state = 'menu';
    this.input.clearActions();
    this.input.clearTouch();
    this.ui.resetTouchControls();
    this._acc = 0;
    this.ui.setScreen('menu');
    this.ui.setPauseLocation('');
    this.cameraRig.attractAngle = this.physics.yaw + 0.8;
    this.cameraRig.initialized = false;
    this.cameraRig.update(0.016, this.physics, this.carModel, { attract: true });
    this._playerPos.set(this.physics.x, this.physics.y, this.physics.z);
    this.world._colPos.x = 1e9;
    this.world.update(0.016, this.camera, this._playerPos);
    this.carModel.update(0.016, this.physics, {});
    this._updateCarLights();
    // Let the HUD fade away while still rendering the menu frame.
    this.state = 'menu';
    this._needsRender = true;
    this.perf.reset();
    this.perf.resetScale();
    this._last = performance.now();
  }

  _resetCarToStart() {
    const p = this.world.getStartPose();
    this.physics.reset(p.x, p.z, p.y, p.yaw);
    this._acc = 0;
    this._playerPos.set(this.physics.x, this.physics.y, this.physics.z);
  }

  recoverCar(fromPause = false) {
    const p = this.physics;
    const pose = this.world.roads.findResetPose(p.x, p.z, p.yaw);
    p.reset(pose.x, pose.z, pose.y, pose.yaw);
    this._acc = 0;
    this._playerPos.set(p.x, p.y, p.z);
    this.cameraRig.snap(p, this.carModel);
    this.world._colPos.x = 1e9;
    this.world.update(0, this.camera, this._playerPos);
    this.cameraRig.snap(p, this.carModel);
    const road = pose.roadId ? this.world.roads.roadById.get(pose.roadId) : null;
    this.input.consume('reset');
    if (fromPause) {
      this.resume();
      this.ui.toast('Car recovered', road ? road.name : 'Nearest lane', 'info', 2400, 'Recover');
    } else if (this.state === 'playing') {
      this.ui.toast('Car recovered', road ? road.name : 'Nearest lane', 'info', 2400, 'Recover');
      this._hudTimer = 0; this._mapTimer = 0;
    }
  }

  _onModalClose() {
    // If the time slider was altered while paused, make sure the world preview
    // and the saved clock agree with the sky after closing.
    this._persistClock(false);
    this.input.consume('pause');
    this._needsRender = true;
    if (this.state === 'playing') { this._last = performance.now(); }
  }

  _onAutoDowngrade(next, prev) {
    const nextLabel = GRAPHICS_PRESETS[next]?.label || next;
    const prevLabel = GRAPHICS_PRESETS[prev]?.label || prev;
    this.settings.applyPreset(next);
    this.perf.resetScale();
    this.ui.toast(`Auto quality · ${nextLabel}`, `Stepped down from ${prevLabel} to protect frame rate`, 'warn', 5200, 'Adaptive');
    this._perfUiTimer = 0;
  }

  // ===========================================================================
  // Settings changes
  // ===========================================================================
  _onSettingsChange(keys) {
    const has = (k) => keys.includes(k);
    const settings = this.settings;

    if (has('paint')) {
      this.carModel.setPaint(settings.get('paint'));
    }
    if (has('timeOfDay')) {
      // Push the newly chosen hour straight into the sky. (Never persist the
      // clock back first: that would overwrite the value the user just set.)
      this.world.applyTime();
      this.world.sky._envTimer = 0;
      this._clockTimer = 0.5;
      if (this.state === 'paused') this._needsRender = true;
    }
    if (has('weather')) {
      this.world.applyWeather();
      this.world.sky._envTimer = 0;
      if (this.state === 'paused') this._needsRender = true;
    }
    if (has('cameraMode')) {
      const m = settings.get('cameraMode');
      if (CAMERA_MODES.includes(m)) this.cameraRig.mode = m;
    }
    if (has('touchControls')) {
      this._updateTouchMode();
    }
    if (has('autoAdapt')) {
      this.perf.autoAdapt = settings.get('autoAdapt') !== false;
      if (this.perf.autoAdapt) this.perf._lowStreak = 0;
    }
    if (keys.some((k) => AUDIO_KEYS.has(k))) {
      this.audio.refreshVolumes();
    }
    if (keys.some((k) => GRAPHICS_KEY_SET.has(k))) {
      this._applyGraphicsChange(keys);
    }
    if (has('showPerf') || has('showHud') || has('showFps') || has('units')) {
      this._hudTimer = 0;
      if (has('showPerf')) this._perfUiTimer = 0;
    }
    if (this.state === 'paused') this._needsRender = true;
  }

  _applyGraphicsChange(keys) {
    const settings = this.settings;
    if (this.state !== 'loading' && this.state !== 'boot') {
      // Preserve the current in-game clock before any force-updating systems.
      settings.values.timeOfDay = this.world.sky.time;
    }
    this.renderer.applyQuality();
    if (this.world.built) this.world.applyGraphics();
    this.carModel.applyQuality(settings.get('qualityPreset'));
    this.effects.applyQuality();
    if (keys.includes('renderScale') || keys.includes('minDynamicScale') || keys.includes('targetFps') ||
        keys.includes('qualityPreset') || keys.includes('dynamicResolution')) {
      this.perf.resetScale();
    }
    this._perfUiTimer = 0;
  }

  _persistClock(save = false, syncUi = true) {
    const sky = this.world.sky;
    if (!sky) return;
    this.settings.values.timeOfDay = sky.time;
    if (syncUi && this.ui) this.ui.syncWorldClock(sky.time);
    if (save) {
      try { this.settings.save(); } catch (e) { /* ignore */ }
    }
  }

  // ===========================================================================
  // Keyboard shortcuts outside the driving loop
  // ===========================================================================
  _handleGlobalKey(e) {
    if (e.repeat) return;
    if (e.code === 'Escape' && this.ui.modalOpen) {
      e.preventDefault();
      this.audio.ui('back');
      this.ui.closeSettings();
      this.input.consume('pause');
      return;
    }
    if (e.code === 'Enter' && this.state === 'menu' && !this.ui.modalOpen) {
      e.preventDefault();
      this.input.consume('confirm');
      this.startGame();
      return;
    }
    if (e.code === 'Escape' && this.state === 'paused' && !this.ui.modalOpen) {
      // The pause action queued by Input is consumed on the next paused tick.
    }
  }

  // ===========================================================================
  // Main loop
  // ===========================================================================
  _frame(now) {
    this._raf = requestAnimationFrame(this._frame);
    let rawDt = (now - this._last) / 1000;
    this._last = now;
    if (!Number.isFinite(rawDt) || rawDt < 0) rawDt = 0;
    if (rawDt > 0.35) rawDt = 0.35;

    this.input.update(rawDt);
    this._frameCount++;

    switch (this.state) {
      case 'menu':
        this._tickMenu(rawDt);
        break;
      case 'playing':
        this._tickPlaying(rawDt);
        break;
      case 'paused':
        this._tickPaused(rawDt);
        break;
      default:
        break;
    }
  }

  _tickMenu(rawDt) {
    const dt = Math.min(rawDt, 0.05) || 0.0001;
    const input = this.input;

    // Global/gamepad shortcuts from the title screen.
    if (!this.ui.modalOpen) {
      if (input.consume('confirm') || input.consume('pause')) {
        input.clearActions();
        this.startGame();
        return;
      }
      input.consume('camera'); input.consume('reset'); input.consume('hud'); input.consume('perf'); input.consume('mute');
    } else {
      if (input.consume('pause')) { this.ui.closeSettings(); input.consume('pause'); }
      input.clearActions();
    }

    this._updateAttract(dt);
    this._render(rawDt, false);
    this._syncClock(dt);
  }

  _updateAttract(dt) {
    const p = this.physics;
    const input = this.input.state;
    // Smoothly bleed keyboard throttle/steer back to centre while in the menu.
    input.throttle = 0; input.brake = 0; input.steer = 0; input.handbrake = false;
    this.cameraRig.update(dt, p, this.carModel, { attract: true });
    this._playerPos.set(p.x, p.y, p.z);
    this.world.update(dt, this.camera, this._playerPos);
    p.wetness = this.world.sky.wetness;
    this.carModel.update(dt, p, {});
    this._updateCarLights();
    this.renderer.setSpeedBlur(0);
    if (this.audio.ready) {
      this.audio.update(dt, p, this.world.sky, { throttle: 0, cameraMode: 'chase', attract: true, paused: false });
    }
  }

  _tickPaused(rawDt) {
    const input = this.input;
    const pauseAction = input.consume('pause');
    if (this.ui.modalOpen) {
      if (pauseAction) { this.ui.closeSettings(); input.clearActions(); }
      else input.clearActions();
    } else if (pauseAction) {
      this.resume();
      return;
    } else {
      input.clearActions();
    }

    // Keep the quiet cabin ambience fading while paused, without advancing the world.
    if (this.audio.ready) {
      this.audio.update(Math.min(rawDt, 0.05), this.physics, this.world.sky, { throttle: 0, cameraMode: this.cameraRig.mode, paused: true, attract: false });
    }

    if (this._needsRender) {
      this._needsRender = false;
      // Preview live settings changes (time, weather, paint, quality) in the paused backdrop.
      // A zero-length world update re-syncs sky, water, wet roads and terrain without simulating.
      this.world.update(0, this.camera, this._playerPos);
      this.carModel.update(0.0001, this.physics, {});
      this._updateCarLights();
      this.renderer.render(this.scene, this.camera, 0);
    }
  }

  _tickPlaying(rawDt) {
    const input = this.input;
    if (this._handlePlayActions()) {
      if (this.state !== 'playing') return;
    }
    if (this.ui.modalOpen) {
      // Should not normally happen while driving, but never simulate behind a modal.
      this._render(rawDt, false);
      return;
    }

    const dt = Math.min(rawDt, 0.05);
    this._simulate(dt);
    this._render(rawDt, true);
    this._syncClock(dt);
  }

  _handlePlayActions() {
    const input = this.input;
    if (input.consume('camera')) {
      const mode = this.cameraRig.nextMode();
      this.ui.toast('Camera', this.cameraRig.modeLabel, 'teal', 1300, 'View');
      void mode;
    }
    if (input.consume('reset')) {
      this.recoverCar(false);
    }
    if (input.consume('hud')) {
      const v = !this.settings.get('showHud');
      this.settings.set('showHud', v);
      this.ui.toast(v ? 'HUD shown' : 'HUD hidden', 'Press H to toggle', 'info', 1500, 'Display');
    }
    if (input.consume('perf')) {
      const v = !this.settings.get('showPerf');
      this.settings.set('showPerf', v);
      this.ui.toast(v ? 'Performance overlay on' : 'Performance overlay off', 'F3', 'info', 1500, 'Telemetry');
      this._perfUiTimer = 0;
    }
    if (input.consume('mute')) {
      const v = !this.settings.get('muted');
      this.settings.set('muted', v);
      this.ui.toast(v ? 'Audio muted' : 'Audio unmuted', 'Press M to toggle', 'info', 1600, 'Audio');
    }
    if (input.consume('pause')) {
      this.pause();
      return true;
    }
    input.consume('confirm');
    return false;
  }

  _simulate(dt) {
    const p = this.physics;
    const sky = this.world.sky;
    const input = this.input;
    const state = input.state;
    p.wetness = sky.wetness;

    // Fixed-step physics (120 Hz) decoupled from rendering.
    this._acc += dt;
    let steps = 0;
    const colliders = this.world.getColliders();
    let shifted = false;
    let prevShiftEvent = p.shiftEvent;
    while (this._acc >= PHYS_STEP && steps < MAX_STEPS) {
      p.step(PHYS_STEP, state, colliders);
      this._acc -= PHYS_STEP;
      steps++;
      if (p.shiftEvent > prevShiftEvent + 0.001) shifted = true;
      prevShiftEvent = p.shiftEvent;
      if (p.collisionEvent) this._onCollision(p.collisionEvent);
    }
    if (steps === MAX_STEPS) this._acc = 0; // drop backlog after a long hitch
    if (shifted) this.audio.shift();

    const dtSim = steps > 0 ? dt : 0.0001;

    // Car visuals and lights.
    this.carModel.update(dtSim, p, {});
    if (shifted) this.cameraRig.addShake(0.08);
    this._updateCarLights();

    // Camera follows physics and terrain.
    this.cameraRig.update(dtSim, p, this.carModel, { attract: false });
    this._playerPos.set(p.x, p.y, p.z);

    // Streamed world (sky, weather, terrain, scatter, water, colliders).
    this.world.update(dtSim, this.camera, this._playerPos);

    // Surface effects consume the collision event for their impact puff.
    this.effects.update(dtSim, p, this.camera, sky, this.cameraRig.mode);

    // Speed blur / vignette.
    const blurK = clamp((p.speedKmh - 85) / 150, 0, 1);
    this.renderer.setSpeedBlur(blurK);

    // Audio mix.
    if (this.audio.ready) {
      this.audio.update(dtSim, p, sky, {
        throttle: state.throttle, cameraMode: this.cameraRig.mode, paused: false, attract: false,
      });
    }

    // HUD, minimap, discoveries and overlay are throttled to keep UI cheap.
    this._tickTimers(dtSim);
  }

  _tickTimers(dt) {
    this._hudTimer -= dt;
    this._mapTimer -= dt;
    this._discTimer -= dt;
    this._perfUiTimer -= dt;

    if (this._hudTimer <= 0) {
      this._hudTimer = 0.05;
      this._updateHud(0);
    }
    if (this._mapTimer <= 0) {
      this._mapTimer = 0.09;
      this.ui.drawMinimap(this.physics.x, this.physics.z, this.physics.yaw, this.discovered);
    }
    if (this._discTimer <= 0) {
      this._discTimer = 0.28;
      this._checkDiscoveries();
    }
    if (this._perfUiTimer <= 0) {
      this._perfUiTimer = 0.2;
      this._updatePerfUi();
    }
  }

  _onCollision(ev) {
    const impact = ev.speed || 0;
    if (impact < 0.4) return;
    this.cameraRig.addShake(clamp(impact * 0.055, 0.05, 0.85));
    this.audio.collision(impact);
    // Light gamepad rumble when supported.
    try {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      for (const pad of pads) {
        if (pad && pad.connected && pad.vibrationActuator && impact > 2.5) {
          pad.vibrationActuator.playEffect('dual-rumble', {
            duration: 160, strongMagnitude: clamp(impact / 14, 0.1, 0.8), weakMagnitude: clamp(impact / 22, 0.05, 0.5),
          }).catch(() => {});
          break;
        }
      }
    } catch (e) { /* haptics unavailable */ }
  }

  _updateCarLights() {
    const sky = this.world.sky;
    const nightness = Math.max(sky.night, 1 - sky.daylight * 1.15);
    const on = sky.night > 0.22 || sky.daylight < 0.52;
    this.carModel.setLights({ headlights: on, nighttime: clamp(nightness, 0, 1) });
  }

  _render(rawDt, allowAdaptive) {
    this.perf.update(rawDt, allowAdaptive);
    this.renderer.render(this.scene, this.camera, rawDt);
  }

  _syncClock(dt) {
    this._clockTimer -= dt;
    if (this._clockTimer > 0) return;
    this._clockTimer = 0.5;
    this._persistClock(false, true);
  }

  // ===========================================================================
  // HUD helpers
  // ===========================================================================
  _formatTime(hour) {
    const h = ((hour % 24) + 24) % 24;
    const hh = Math.floor(h);
    const mm = Math.floor((h - hh) * 60);
    return `${hh < 10 ? '0' + hh : hh}:${mm < 10 ? '0' + mm : mm}`;
  }

  _periodName(hour) {
    if (hour >= 5.5 && hour < 11) return 'Morning';
    if (hour >= 11 && hour < 16.5) return 'Midday';
    if (hour >= 16.5 && hour < 20.5) return 'Golden hour';
    return 'Night';
  }

  _weatherLabel(sky) {
    if (sky.rainAmount > 0.3) return 'Rain';
    if (sky.cloudiness > 0.62) return 'Overcast';
    if (sky.cloudiness > 0.4) return 'Cloudy';
    return 'Clear';
  }

  _areaName(p) {
    const x = p.x, z = p.z;
    const villageD = Math.hypot(x - VILLAGE.center[0], z - VILLAGE.center[1]);
    if (villageD < 270) return "Alder's Rest";
    if (p.roadId === 'ridgeline-pass' || x > 790 || z < -500) return 'Ridgeline Range';
    if (Math.hypot(x - DISTRICT.whisperPines.x, z - DISTRICT.whisperPines.z) < 200) return 'Whisper Pines';
    if (Math.hypot(x - DISTRICT.oldMillFord.x, z - DISTRICT.oldMillFord.z) < 115) return 'Old Mill Ford';
    const field = fieldAt(x, z);
    if (field) return 'Farmland';
    if (p.inWater) return 'Mirrorwater';
    return 'Aurelia Valley';
  }

  _locationInfo(p) {
    const area = this._areaName(p);
    let location = p.roadName || null;
    if (!location) {
      if (p.onBridge) location = 'Mirrorwater Bridge';
      else if (p.inWater) location = 'Mirrorwater River';
      else {
        const field = fieldAt(p.x, p.z);
        if (field) location = field.field.name;
        else if (p.surface === 'rock') location = 'Rocky highlands';
        else if (p.surface === 'mud') location = 'Wet lowlands';
        else if (p.surface === 'grass') location = 'Open meadows';
        else location = 'Backcountry';
      }
    }
    return { location, area };
  }

  _updateHud() {
    const p = this.physics;
    const s = this.settings;
    const sky = this.world.sky;
    const units = s.get('units') === 'mph';
    const info = this._locationInfo(p);
    const preset = GRAPHICS_PRESETS[s.get('qualityPreset')];
    const surfaceLabel = p.inWater ? 'Water crossing' : (p.surfaceInfo && p.surfaceInfo.label) || 'Asphalt';
    this.ui.updateHud({
      speed: units ? p.speedMph : p.speedKmh,
      speedKmh: p.speedKmh,
      speedUnit: units ? 'MPH' : 'KM/H',
      gear: p.gearLabel,
      rpm: p.rpm,
      throttle: this.input.state.throttle,
      brake: this.input.state.brake,
      handbrake: p.handbrake,
      location: info.location,
      area: info.area,
      surface: surfaceLabel,
      onRoad: p.onRoad,
      weather: this._weatherLabel(sky),
      time: this._formatTime(sky.time),
      cameraMode: this.cameraRig.mode,
      fps: this.perf.fpsSmooth,
      targetFps: s.get('targetFps') || 30,
      preset: preset ? preset.label : '',
      showFps: !!s.get('showFps'),
      showHud: !!s.get('showHud'),
      showHints: !!s.get('hints'),
      speedVignette: s.get('postProcessing') !== false,
    });
  }

  _updatePerfUi() {
    const show = !!this.settings.get('showPerf');
    if (this.state !== 'playing') {
      this.ui.updatePerf({ show: false });
      return;
    }
    const r = this.renderer.getInfo();
    const ws = this.world.getStats();
    const ts = ws.terrain || {};
    const sc = ws.scatter || {};
    const fx = this.effects.getStats();
    const pf = this.perf.getStats();
    const p = this.physics;
    const sky = this.world.sky;
    const preset = GRAPHICS_PRESETS[this.settings.get('qualityPreset')];
    this.ui.updatePerf({
      show,
      gpu: r.gpu,
      fps: pf.fpsSmooth,
      avgMs: pf.avgMs,
      p1Ms: pf.p1Ms,
      targetFps: pf.targetFps,
      dynamicScale: pf.dynamicScale,
      presetLabel: preset ? preset.label : pf.preset,
      width: r.width, height: r.height, pixelRatio: r.pixelRatio,
      calls: r.calls, triangles: r.triangles,
      geometries: r.geometries, textures: r.textures, programs: r.programs,
      leaves: ts.activeLeaves || 0, cached: ts.cached || 0, queued: ts.queued || 0,
      trees: sc.trees || 0, rocks: sc.rocks || 0, bushes: sc.bushes || 0, grass: sc.grass || 0,
      particlesActive: fx.particlesActive, particlesBudget: fx.particlesBudget, skids: fx.skids,
      colliders: ws.colliders || 0, surface: p.surfaceInfo?.label || p.surface,
      timeStr: this._formatTime(sky.time), weather: this._weatherLabel(sky), wetness: sky.wetness,
      history: this.perf.getHistory(),
    });
  }

  // ===========================================================================
  // Discoveries
  // ===========================================================================
  _loadDiscovered() {
    try {
      const raw = localStorage.getItem(POI_STORAGE_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return new Set(arr.filter((id) => POIS.some((q) => q.id === id)));
      }
    } catch (e) { /* storage unavailable */ }
    return new Set();
  }

  _saveDiscovered() {
    try { localStorage.setItem(POI_STORAGE_KEY, JSON.stringify(Array.from(this.discovered))); } catch (e) { /* ignore */ }
  }

  _checkDiscoveries() {
    const p = this.physics;
    for (const poi of POIS) {
      if (this.discovered.has(poi.id)) continue;
      const r = poi.id === 'alder-rest' ? 245 : poi.radius + 32;
      const dx = p.x - poi.x, dz = p.z - poi.z;
      if (dx * dx + dz * dz < r * r) {
        this.discovered.add(poi.id);
        this._saveDiscovered();
        this.audio.ui('discover');
        this.ui.toast(poi.name, poi.subtitle, 'good', 4800, 'Discovered');
        if (this.discovered.size === POIS.length) {
          setTimeout(() => {
            if (this.state !== 'loading') this.ui.toast('Aurelia Valley explored', 'All five landmarks discovered', 'teal', 5600, 'Complete');
          }, 1100);
        }
      }
    }
  }

  // ===========================================================================
  // Debug API
  // ===========================================================================
  _installDebugApi() {
    const self = this;
    const listeners = new Map();
    const api = {
      game: this,
      settings: this.settings,
      renderer: this.renderer,
      world: this.world,
      physics: this.physics,
      car: this.carModel,
      carModel: this.carModel,
      camera: this.camera,
      cameraRig: this.cameraRig,
      effects: this.effects,
      audio: this.audio,
      perf: this.perf,
      ui: this.ui,
      input: this.input,
      get state() { return self.state; },
      emit(event, detail) {
        const arr = listeners.get(event);
        if (arr) for (const fn of arr) { try { fn(detail); } catch (e) { console.error(e); } }
      },
      on(event, fn) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(fn);
        return () => listeners.get(event)?.delete(fn);
      },
      start() { self.startGame(); },
      pause() { self.pause(); },
      resume() { self.resume(); },
      recover() { self.recoverCar(self.state === 'paused'); },
      setQuality(name) {
        if (!GRAPHICS_PRESETS[name]) return false;
        self.settings.applyPreset(name);
        return true;
      },
      teleport(x, z, yaw = null) { return self.teleport(x, z, yaw); },
      teleportDestination(id) { return self.teleportDestination(id); },
      stats() { return self.getDebugStats(); },
    };
    this.debugApi = api;
    window.kinggray = api;
    window.__KG = api;
  }

  teleport(x, z, yaw = null) {
    const p = this.physics;
    const yy = yaw === null ? p.yaw : yaw;
    const y = this.world.sampler.heightAt(x, z);
    p.reset(x, z, y, yy);
    this._acc = 0;
    this._playerPos.set(p.x, p.y, p.z);
    this.world._colPos.x = 1e9;
    this.cameraRig.snap(p, this.carModel);
    if (this.state === 'menu') {
      this.cameraRig.attractAngle = p.yaw + 0.8;
      this.cameraRig.initialized = false;
      this.cameraRig.update(0.016, p, this.carModel, { attract: true });
    }
    this.world.update(0, this.camera, this._playerPos);
    if (this.state === 'playing') this.cameraRig.snap(p, this.carModel);
    this._hudTimer = 0; this._mapTimer = 0; this._discTimer = 0.1; this._needsRender = true;
    return { x: p.x, y: p.y, z: p.z, yaw: p.yaw };
  }

  teleportDestination(id) {
    const pose = this.world.getPoseAtDestination(id);
    if (!pose) return null;
    return this.teleport(pose.x, pose.z, pose.yaw);
  }

  getDebugStats() {
    const p = this.physics;
    const cam = this.camera;
    const r = this.renderer.getInfo();
    return {
      state: this.state,
      fps: this.perf.fpsSmooth,
      frameMs: this.perf.frameMs,
      avgMs: this.perf.avgMs,
      p1Ms: this.perf.p1Ms,
      dynamicScale: this.perf.dynamicScale,
      preset: this.settings.get('qualityPreset'),
      render: r,
      physics: {
        x: p.x, y: p.y, z: p.z, yaw: p.yaw, speed: p.speed, speedKmh: p.speedKmh, rpm: p.rpm,
        gear: p.gearLabel, gearIndex: p.gearIndex, vF: p.vF, vLat: p.vLat, yawRate: p.yawRate,
        steer: p.steer, onRoad: p.onRoad, onBridge: p.onBridge, inWater: p.inWater, surface: p.surface,
        roadId: p.roadId, roadName: p.roadName, wheelSlipRear: p.wheelSlipRear,
        wheelSlipFront: p.wheelSlipFront, lateralSlipRear: p.lateralSlipRear, ax: p.ax, ay: p.ay,
        throttle: p.throttle, brake: p.brake, handbrake: p.handbrake,
      },
      world: this.world.getStats(),
      effects: this.effects.getStats(),
      perf: this.perf.getStats(),
      audio: { ready: this.audio.ready, ctxState: this.audio.ctx ? this.audio.ctx.state : 'none' },
      camera: { mode: this.cameraRig.mode, x: cam.position.x, y: cam.position.y, z: cam.position.z, fov: cam.fov },
      input: { ...this.input.state },
      discovered: Array.from(this.discovered),
      loadingError: this._loadingError ? String(this._loadingError) : null,
    };
  }
}
