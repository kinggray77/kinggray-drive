// KINGGRAY DRIVE interface: loading screen, main menu, pause menu, in-game HUD
// (speedometer / tach, gear, minimap, toasts, FPS pill), performance overlay
// and the full settings modal (graphics, audio, controls, world).

import { GRAPHICS_PRESETS, PRESET_ORDER, PAINTS } from '../core/Settings.js';
import { clamp } from '../world/Geo.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pad2 = (n) => (n < 10 ? '0' + n : '' + n);

// --- Speedometer geometry -----------------------------------------------------
const CX = 120, CY = 120, R = 92, A0 = 135, A1 = 405;
function polar(r, deg) {
  const a = (deg * Math.PI) / 180;
  return [CX + r * Math.cos(a), CY + r * Math.sin(a)];
}
function arcPath(r, a0, a1) {
  const [x0, y0] = polar(r, a0);
  const [x1, y1] = polar(r, a1);
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

const TIME_PRESETS = [
  { h: 8.25, label: 'Morning' },
  { h: 13.5, label: 'Midday' },
  { h: 18.9, label: 'Golden hour' },
  { h: 22.6, label: 'Night' },
];
const WEATHER_CYCLE = ['auto', 'clear', 'cloudy', 'overcast', 'rain'];
const WEATHER_LABELS = { auto: 'Auto', clear: 'Clear', cloudy: 'Cloudy', overcast: 'Overcast', rain: 'Rain' };
const CAMERA_LABELS = { chase: 'Chase', close: 'Close', hood: 'Hood', cockpit: 'Cockpit' };
const SHADOW_LABELS = ['Off', 'Basic · 512', 'Medium · 1024', 'High · 2048', 'Ultra · 2048 soft'];
const TERRAIN_LABELS = ['Basic', 'Low', 'Medium', 'High', 'Ultra'];
const TEX_LABELS = ['Low · 512', 'Medium · 1024', 'High · 2048'];
const REFL_LABELS = ['Off (slow)', 'Low', 'Medium', 'High'];

export class Ui {
  constructor(settings, audio, callbacks = {}) {
    this.settings = settings;
    this.audio = audio;
    this.cb = callbacks;
    this.screen = 'loading';
    this.modalOpen = false;
    this.activeTab = 'graphics';
    this.controls = {};
    this._toastTimer = 0;
    this.touchMode = false;
    this.touch = { active: false, steer: 0, throttle: 0, brake: 0, handbrake: false };
    this._touchHeld = { steer: false, gas: false, brake: false, handbrake: false };
    this._touchResetFns = [];
    this.root = $('#ui-root');
    this._build();
    this._bindSettings();
    this.syncSettings();
    this.syncCarCard();
    this.setPresetState();
  }

  // ---------------------------------------------------------------------------
  // DOM construction
  // ---------------------------------------------------------------------------
  _build() {
    this.root.innerHTML = `
      ${this._loadingHtml()}
      ${this._menuHtml()}
      ${this._hudHtml()}
      ${this._pauseHtml()}
      ${this._perfHtml()}
      ${this._modalHtml()}
      <div id="toasts"></div>
    `;
    this.el = {
      loading: $('#loading', this.root),
      menu: $('#menu', this.root),
      hud: $('#hud', this.root),
      pause: $('#pause', this.root),
      perf: $('#perf', this.root),
      modal: $('#settings-modal', this.root),
      toasts: $('#toasts', this.root),
    };
    this._initGaugeTicks();
    this._bindMenu();
    this._bindHud();
    this._bindPause();
    this._bindModal();
    this._mmCtx = $('#minimap', this.root).getContext('2d');
    this._perfCtx = $('#perf-graph', this.root).getContext('2d');
    this.setScreen('loading');
  }

  _loadingHtml() {
    return `
      <div id="loading">
        <div class="load-top">
          <div class="brand-mark">
            <div class="brand-word"><span class="kg">KINGGRAY</span> <span class="kd">DRIVE</span></div>
            <div class="brand-rule"><span class="brand-sub">Aurelia Valley · Open World Driving</span><span class="bar"></span></div>
          </div>
        </div>
        <div class="load-bar-wrap">
          <div class="load-status-row">
            <span class="load-label" id="load-label">Starting engine</span>
            <span class="load-pct" id="load-pct">0%</span>
          </div>
          <div class="load-bar"><div class="load-fill" id="load-fill"></div></div>
          <div class="load-meta">
            <span id="load-gpu">WebGL2 · detecting GPU</span>
            <span>Kestrel Vanta GT</span>
          </div>
        </div>
        <div class="load-tip" id="load-tip"></div>
      </div>`;
  }

  _menuHtml() {
    const paints = Object.entries(PAINTS).map(([key, p]) => `<button class="swatch" data-paint="${key}" style="background:#${p.color.toString(16).padStart(6, '0')}" title="${esc(p.label)}" aria-label="${esc(p.label)}"></button>`).join('');
    return `
      <div id="menu" class="screen hidden">
        <div class="menu-top-right">
          <div class="gpu-badge" id="menu-gpu">GPU · <b>detecting</b></div>
        </div>
        <div class="menu-left">
          <div class="menu-brand">
            <div class="brand-mark">
              <div class="brand-word"><span class="kg">KINGGRAY</span> <span class="kd">DRIVE</span></div>
              <div class="brand-rule"><span class="brand-sub">Aurelia Valley · Open World Driving</span><span class="bar"></span></div>
            </div>
            <div class="menu-edition"><span class="dot"></span> Season 01 · Kestrel Motors Works Entry</div>
          </div>
          <div class="menu-nav">
            <button class="btn btn-primary" id="btn-play"><span>Drive</span><span class="key kb-only">Enter</span><span class="key touch-only">Tap</span></button>
            <div class="menu-row">
              <button class="btn" id="btn-settings"><span>Settings</span><span class="key">Graphics</span></button>
              <button class="btn" id="btn-controls"><span>Controls</span><span class="key">Input</span></button>
            </div>
          </div>
          <div class="menu-footer">
            <span class="kb-only"><b>WASD</b> / Left stick drive</span>
            <span class="kb-only"><b>Space</b> handbrake</span>
            <span class="kb-only"><b>C</b> camera</span>
            <span class="kb-only"><b>Esc</b> pause</span>
            <span class="touch-only"><b>Drag</b> to steer</span>
            <span class="touch-only"><b>Hold</b> gas · brake</span>
            <span class="touch-only"><b>Handbrake</b> to drift</span>
          </div>
        </div>
        <div class="menu-car-card">
          <div class="car-eyebrow">Kestrel Motors · 2026</div>
          <div class="car-name">Vanta <span>GT</span></div>
          <div class="car-specs">
            <div><b>462</b><span>HP</span></div>
            <div><b>5.2s</b><span>0–100</span></div>
            <div><b>RWD</b><span>Layout</span></div>
            <div><b>7</b><span>Gears</span></div>
          </div>
          <div class="paint-row">
            <span class="lbl">Paint</span>${paints}<span class="paint-name" id="menu-paint-name">Burnished Copper</span>
          </div>
          <div class="menu-quick">
            <button class="chip" id="chip-time" title="Cycle time of day">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
              <span id="chip-time-lbl">Morning</span>
            </button>
            <button class="chip" id="chip-weather" title="Cycle weather">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.5 18a4.5 4.5 0 0 0 .3-9A6 6 0 0 0 6 10.5 3.8 3.8 0 0 0 6.5 18z"/></svg>
              <span id="chip-weather-lbl">Auto</span>
            </button>
          </div>
        </div>
      </div>`;
  }

  _hudHtml() {
    return `
      <div id="hud" class="hidden">
        <div class="speed-vignette" id="speed-vignette"></div>
        <div class="hud-tl">
          <div class="hud-loc">
            <span class="eyebrow">Aurelia Valley</span>
            <strong id="hud-location">Kingsway Loop</strong>
          </div>
          <div class="hud-tag-row">
            <span class="tag accent" id="hud-surface">Asphalt</span>
            <span class="tag" id="hud-area">Kingsway Loop</span>
          </div>
        </div>
        <div class="hud-tr">
          <div class="fps-pill" id="fps-pill"><b id="fps-num">60</b><span>FPS</span><span class="sep"></span><em id="fps-preset">High</em></div>
          <div class="hud-env" id="hud-env">Morning · Clear</div>
        </div>
        <div class="hud-bl">
          <div class="minimap-wrap"><canvas id="minimap" width="336" height="336"></canvas></div>
          <div class="hints" id="hud-hints">
            <div class="hint-row"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Drive</div>
            <div class="hint-row"><kbd>Space</kbd> Handbrake · <kbd>C</kbd> Camera</div>
            <div class="hint-row"><kbd>R</kbd> Recover · <kbd>Esc</kbd> Pause · <kbd>F3</kbd> Stats</div>
          </div>
        </div>
        <div class="cluster">
          <svg viewBox="0 0 240 240" aria-hidden="true">
            <defs>
              <linearGradient id="rpmGrad" gradientUnits="userSpaceOnUse" x1="30" y1="200" x2="210" y2="200">
                <stop offset="0%" stop-color="#f2a25e"/><stop offset="55%" stop-color="#ef7a3a"/>
                <stop offset="85%" stop-color="#ff5a30"/><stop offset="100%" stop-color="#ff2d1f"/>
              </linearGradient>
            </defs>
            <circle class="gauge-bg" cx="120" cy="120" r="113"/>
            <path class="gauge-arc-bg" d="${arcPath(R, A0, A1)}"/>
            <path class="gauge-arc-speed" d="${arcPath(82, A0, A1)}" pathLength="100" stroke-dasharray="0 100" id="gauge-speed"/>
            <path class="gauge-red" d="${arcPath(101, A0 + 270 * 0.925, A1)}" stroke-width="2.4"/>
            <g id="gauge-ticks"></g>
            <path id="gauge-rpm" class="gauge-arc-rpm" d="${arcPath(R, A0, A1)}" pathLength="100" stroke-dasharray="0 100"/>
            <g id="gauge-needle" transform="rotate(${A0} 120 120)">
              <line class="gauge-needle" x1="196" y1="120" x2="207" y2="120"/>
            </g>
            <text class="hud-rpm-lbl" x="120" y="46">RPM ×1000</text>
            <text class="hud-speed-num" id="hud-speed" x="120" y="129">0</text>
            <text class="hud-speed-unit" id="hud-speed-unit" x="120" y="146">KM/H</text>
            <rect class="hud-gear-box" x="97" y="156" width="46" height="34" rx="3"/>
            <text class="hud-gear-txt" id="hud-gear" x="120" y="173">1</text>
            <text class="hud-gear-lbl" x="120" y="202">GEAR</text>
          </svg>
          <div class="pedal-bars">
            <div class="pedal-bar thr"><i id="pedal-thr"></i></div>
            <div class="pedal-bar brk"><i id="pedal-brk"></i></div>
          </div>
          <div class="handbrake-ind" id="hud-handbrake">Handbrake</div>
        </div>
        <div id="touch" aria-label="Touch driving controls">
          <div class="touch-util">
            <button class="tbtn" id="t-pause" data-action="pause" aria-label="Pause">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M8 5v14M16 5v14"/></svg><span>Pause</span>
            </button>
            <button class="tbtn" id="t-camera" data-action="camera" aria-label="Switch camera">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l1.6-2.2h6.8L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.2"/></svg><span>Camera</span>
            </button>
            <button class="tbtn" id="t-recover" data-action="reset" aria-label="Recover car">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12a7.5 7.5 0 1 1 2.2 5.3"/><path d="M4.5 7.5V12h4.5"/></svg><span>Recover</span>
            </button>
          </div>
          <div class="touch-steer" id="t-steer" role="slider" aria-label="Steering" aria-valuemin="-1" aria-valuemax="1" aria-valuenow="0">
            <span class="t-steer-rail"></span>
            <span class="t-steer-knob" id="t-steer-knob">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5l-5 7 5 7M16 5l5 7-5 7"/></svg>
            </span>
          </div>
          <button class="t-handbrake" id="t-handbrake" aria-label="Handbrake"><span>Handbrake</span></button>
          <button class="t-pedal t-brake" id="t-brake" aria-label="Brake and reverse"><span class="t-pedal-lbl">Brake</span><span class="t-pedal-sub">Hold to reverse</span></button>
          <button class="t-pedal t-gas" id="t-gas" aria-label="Throttle"><span class="t-pedal-lbl">Gas</span></button>
        </div>
      </div>`;
  }

  _pauseHtml() {
    return `
      <div id="pause" class="screen hidden">
        <div class="pause-panel">
          <div class="eyebrow">Kestrel Vanta GT · Paused</div>
          <h2>Paused</h2>
          <div class="pause-loc" id="pause-loc">Kingsway Loop · Aurelia Valley</div>
          <div class="pause-nav">
            <button class="btn btn-primary" id="btn-resume" style="padding:14px 20px;font-size:23px"><span>Resume</span><span class="key kb-only">Esc</span><span class="key touch-only">Tap</span></button>
            <div class="menu-row">
              <button class="btn" id="btn-pause-settings"><span>Settings</span></button>
              <button class="btn" id="btn-pause-controls"><span>Controls</span></button>
            </div>
            <div class="menu-row">
              <button class="btn" id="btn-reset-car"><span>Recover car</span><span class="key">R</span></button>
              <button class="btn" id="btn-main-menu"><span>Main menu</span></button>
            </div>
          </div>
          <div class="pause-foot">
            <span class="kb-only"><b>WASD</b> Drive</span><span class="kb-only"><b>Space</b> Handbrake</span><span class="kb-only"><b>C</b> Camera</span><span class="kb-only"><b>M</b> Mute</span>
            <span class="touch-only"><b>Touch</b> controls active</span><span class="touch-only"><b>Landscape</b> recommended</span>
          </div>
        </div>
      </div>`;
  }

  _perfHtml() {
    return `
      <div id="perf" class="hidden">
        <h4>Performance <span id="perf-gpu">—</span></h4>
        <div class="pf-grid" id="perf-grid"></div>
        <canvas id="perf-graph" width="280" height="42"></canvas>
      </div>`;
  }

  _modalHtml() {
    return `
      <div id="settings-modal" class="hidden" role="dialog" aria-modal="true" aria-label="Settings">
        <div class="modal-panel">
          <div class="modal-head">
            <div class="modal-title">Settings</div>
            <div class="tabs" id="modal-tabs">
              <button class="tab active" data-tab="graphics">Graphics</button>
              <button class="tab" data-tab="audio">Audio</button>
              <button class="tab" data-tab="controls">Controls</button>
              <button class="tab" data-tab="world">World & Car</button>
            </div>
            <button class="modal-close" id="modal-close" aria-label="Close settings">✕</button>
          </div>
          <div class="modal-body">
            <div class="pane active" data-pane="graphics" id="pane-graphics"></div>
            <div class="pane" data-pane="audio" id="pane-audio"></div>
            <div class="pane" data-pane="controls" id="pane-controls"></div>
            <div class="pane" data-pane="world" id="pane-world"></div>
          </div>
          <div class="modal-foot">
            <span class="note">Changes apply instantly and are saved on this device.</span>
            <div class="actions">
              <button class="btn-small" id="btn-reset-graphics">Reset graphics</button>
              <button class="btn-small danger" id="btn-reset-all">Reset everything</button>
            </div>
          </div>
        </div>
      </div>`;
  }

  _initGaugeTicks() {
    const g = $('#gauge-ticks', this.root);
    let html = '';
    const maxRpmTicks = 40; // every 200 rpm up to 8000
    for (let i = 0; i <= maxRpmTicks; i++) {
      const frac = i / maxRpmTicks;
      const angle = A0 + frac * 270;
      const major = i % 5 === 0;
      const [x1, y1] = polar(major ? 85 : 87.5, angle);
      const [x2, y2] = polar(91, angle);
      html += `<line class="gauge-tick${major ? ' major' : ''}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
    }
    for (let i = 0; i <= 8; i++) {
      const angle = A0 + (i / 8) * 270;
      const [x, y] = polar(68, angle);
      html += `<text class="gauge-tick-lbl" x="${x.toFixed(1)}" y="${y.toFixed(1)}">${i}</text>`;
    }
    g.innerHTML = html;
  }

  _bindMenu() {
    $('#btn-play', this.root).addEventListener('click', () => { this.audio?.unlock(); this.audio?.ui('start'); this.cb.onPlay?.(); });
    $('#btn-settings', this.root).addEventListener('click', () => { this.audio?.unlock(); this.audio?.ui('click'); this.openSettings('graphics'); });
    $('#btn-controls', this.root).addEventListener('click', () => { this.audio?.unlock(); this.audio?.ui('click'); this.openSettings('controls'); });
    $$('.swatch', this.root).forEach((b) => b.addEventListener('click', () => {
      this.audio?.unlock(); this.audio?.ui('click');
      this.settings.set('paint', b.dataset.paint);
    }));
    $('#chip-time', this.root).addEventListener('click', () => {
      this.audio?.ui('click');
      const cur = this.settings.get('timeOfDay');
      let idx = 0, best = 99;
      TIME_PRESETS.forEach((t, i) => { const d = Math.abs(t.h - cur); if (d < best) { best = d; idx = i; } });
      const next = TIME_PRESETS[(idx + 1) % TIME_PRESETS.length];
      this.settings.setMany({ timeOfDay: next.h, dayCycle: false });
      this.syncCarCard();
    });
    $('#chip-weather', this.root).addEventListener('click', () => {
      this.audio?.ui('click');
      const cur = this.settings.get('weather') || 'auto';
      const next = WEATHER_CYCLE[(WEATHER_CYCLE.indexOf(cur) + 1) % WEATHER_CYCLE.length];
      this.settings.set('weather', next);
      this.syncCarCard();
    });
  }

  _bindHud() {
    this.hudEls = {
      location: $('#hud-location', this.root), surface: $('#hud-surface', this.root), area: $('#hud-area', this.root),
      env: $('#hud-env', this.root), fpsPill: $('#fps-pill', this.root), fpsNum: $('#fps-num', this.root),
      fpsPreset: $('#fps-preset', this.root), speed: $('#hud-speed', this.root), speedUnit: $('#hud-speed-unit', this.root),
      gear: $('#hud-gear', this.root), rpmArc: $('#gauge-rpm', this.root), speedArc: $('#gauge-speed', this.root),
      needle: $('#gauge-needle', this.root), thr: $('#pedal-thr', this.root), brk: $('#pedal-brk', this.root),
      handbrake: $('#hud-handbrake', this.root), vignette: $('#speed-vignette', this.root), hints: $('#hud-hints', this.root),
    };
    this._bindTouch();
  }

  // On-screen controls for phones and tablets: analog steering pad on the
  // left, gas / brake / handbrake pedals on the right, plus pause, camera
  // and recover shortcuts. Multi-touch safe via per-control pointer capture.
  _bindTouch() {
    const steer = $('#t-steer', this.root);
    const knob = $('#t-steer-knob', this.root);
    if (!steer || !knob) return;

    // --- Analog steering pad --------------------------------------------------
    let steerPid = null;
    const steerFrom = (e) => {
      const r = steer.getBoundingClientRect();
      const knobW = Math.max(24, r.height - 14);
      const half = Math.max(12, r.width / 2 - knobW / 2 - 7);
      const dx = clamp((e.clientX - (r.left + r.width / 2)) / half, -1, 1);
      const dz = 0.06;
      const mag = Math.abs(dx);
      const curved = mag <= dz ? 0 : Math.sign(dx) * Math.pow((mag - dz) / (1 - dz), 1.12);
      knob.style.transform = `translate3d(${(dx * half).toFixed(1)}px, 0, 0)`;
      this.touch.steer = -curved; // drag left = steer left (+1)
      this._touchHeld.steer = true;
      steer.classList.add('engaged');
      steer.classList.toggle('left', this.touch.steer > 0.03);
      steer.classList.toggle('right', this.touch.steer < -0.03);
      steer.setAttribute('aria-valuenow', this.touch.steer.toFixed(2));
      this._emitTouch();
    };
    const resetSteer = (emit = true) => {
      steerPid = null;
      this._touchHeld.steer = false;
      this.touch.steer = 0;
      knob.style.transform = 'translate3d(0px, 0, 0)';
      steer.classList.remove('engaged', 'left', 'right');
      steer.setAttribute('aria-valuenow', '0');
      if (emit) this._emitTouch();
    };
    steer.addEventListener('pointerdown', (e) => {
      if (steerPid !== null) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      steerPid = e.pointerId;
      try { steer.setPointerCapture(steerPid); } catch (err) { /* ignore */ }
      e.preventDefault();
      steerFrom(e);
    });
    steer.addEventListener('pointermove', (e) => {
      if (e.pointerId !== steerPid) return;
      e.preventDefault();
      steerFrom(e);
    });
    const steerEnd = (e) => {
      if (steerPid === null || (e && e.pointerId !== undefined && e.pointerId !== steerPid)) return;
      resetSteer(true);
    };
    steer.addEventListener('pointerup', steerEnd);
    steer.addEventListener('pointercancel', steerEnd);
    steer.addEventListener('lostpointercapture', steerEnd);
    steer.addEventListener('contextmenu', (e) => e.preventDefault());
    this._touchResetFns.push(() => resetSteer(false));

    // --- Hold buttons: gas, brake / reverse, handbrake -------------------------
    const bindHold = (selector, heldKey, field, value) => {
      const el = $(selector, this.root);
      if (!el) return;
      let pid = null;
      const release = (emit = true) => {
        pid = null;
        this._touchHeld[heldKey] = false;
        this.touch[field] = typeof value === 'boolean' ? false : 0;
        el.classList.remove('pressed', 'engaged');
        if (emit) this._emitTouch();
      };
      el.addEventListener('pointerdown', (e) => {
        if (pid !== null) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        pid = e.pointerId;
        try { el.setPointerCapture(pid); } catch (err) { /* ignore */ }
        e.preventDefault();
        this._touchHeld[heldKey] = true;
        this.touch[field] = value;
        el.classList.add('pressed', 'engaged');
        this._emitTouch();
      });
      const end = (e) => {
        if (pid === null || (e && e.pointerId !== undefined && e.pointerId !== pid)) return;
        release(true);
      };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
      el.addEventListener('lostpointercapture', end);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
      this._touchResetFns.push(() => release(false));
    };
    bindHold('#t-gas', 'gas', 'throttle', 1);
    bindHold('#t-brake', 'brake', 'brake', 1);
    bindHold('#t-handbrake', 'handbrake', 'handbrake', true);

    // --- Tap buttons: pause, camera, recover -----------------------------------
    $$('.tbtn', this.root).forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        btn.classList.add('pressed');
        this.audio?.unlock();
        this.audio?.ui('click');
        this.cb.onHudAction?.(btn.dataset.action);
        setTimeout(() => btn.classList.remove('pressed'), 170);
      });
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });

    // Dropping focus or hiding the tab must never leave a control stuck down.
    window.addEventListener('blur', () => this.resetTouchControls());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.resetTouchControls(); });
  }

  _emitTouch() {
    const h = this._touchHeld;
    this.touch.active = !!(h.steer || h.gas || h.brake || h.handbrake);
    this.cb.onTouch?.({
      active: this.touch.active, steer: this.touch.steer, throttle: this.touch.throttle,
      brake: this.touch.brake, handbrake: this.touch.handbrake,
    });
  }

  resetTouchControls() {
    if (!this._touchResetFns || this._touchResetFns.length === 0) return;
    for (const fn of this._touchResetFns) fn();
    for (const k of Object.keys(this._touchHeld)) this._touchHeld[k] = false;
    this.touch.steer = 0; this.touch.throttle = 0; this.touch.brake = 0; this.touch.handbrake = false;
    this._emitTouch();
  }

  setTouchMode(on) {
    const v = !!on;
    if (this.touchMode === v) return;
    this.touchMode = v;
    document.documentElement.classList.toggle('touch-mode', v);
    if (!v) this.resetTouchControls();
  }

  _bindPause() {
    $('#btn-resume', this.root).addEventListener('click', () => { this.audio?.ui('click'); this.cb.onResume?.(); });
    $('#btn-pause-settings', this.root).addEventListener('click', () => { this.audio?.ui('click'); this.openSettings('graphics'); });
    $('#btn-pause-controls', this.root).addEventListener('click', () => { this.audio?.ui('click'); this.openSettings('controls'); });
    $('#btn-reset-car', this.root).addEventListener('click', () => { this.audio?.ui('click'); this.cb.onResetCar?.(); });
    $('#btn-main-menu', this.root).addEventListener('click', () => { this.audio?.ui('click'); this.cb.onMainMenu?.(); });
  }

  _bindModal() {
    $$('.tab', this.el.modal).forEach((t) => t.addEventListener('click', () => this.setTab(t.dataset.tab)));
    $('#modal-close', this.root).addEventListener('click', () => { this.audio?.ui('back'); this.closeSettings(); });
    this.el.modal.addEventListener('mousedown', (e) => { if (e.target === this.el.modal) this.closeSettings(); });
    $('#btn-reset-graphics', this.root).addEventListener('click', () => {
      this.audio?.ui('click');
      const tag = this.settings.get('qualityPreset');
      this.settings.applyPreset(tag);
      if (this.settings.get('autoAdapt') !== true) this.settings.set('autoAdapt', true);
    });
    $('#btn-reset-all', this.root).addEventListener('click', () => {
      this.audio?.ui('click');
      this.settings.resetAll();
      this.toast('Settings reset', 'Restored defaults for this device', 'info', 3200, 'Settings');
    });
    this._buildGraphicsPane();
    this._buildAudioPane();
    this._buildControlsPane();
    this._buildWorldPane();
  }

  // ---------------------------------------------------------------------------
  // Settings controls
  // ---------------------------------------------------------------------------
  _optRow(parent, label, desc) {
    const row = document.createElement('div');
    row.className = 'opt-row';
    const name = document.createElement('div');
    name.innerHTML = `<span class="opt-name">${esc(label)}</span>${desc ? `<span class="opt-desc">${esc(desc)}</span>` : ''}`;
    const ctrl = document.createElement('div');
    ctrl.className = 'opt-ctrl';
    row.append(name, ctrl);
    parent.append(row);
    return ctrl;
  }

  _addSlider(parent, { key, label, desc, min, max, step, fmt }) {
    const ctrl = this._optRow(parent, label, desc);
    const input = document.createElement('input');
    input.type = 'range'; input.min = min; input.max = max; input.step = step; input.dataset.key = key;
    const val = document.createElement('span');
    val.className = 'opt-val';
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      if (val) val.textContent = fmt ? fmt(v) : v;
      this.settings.set(key, v);
    });
    ctrl.append(input, val);
    this.controls[key] = { type: 'range', input, val, fmt };
  }

  _addSelect(parent, { key, label, desc, options, numeric = false }) {
    const ctrl = this._optRow(parent, label, desc);
    const select = document.createElement('select');
    select.dataset.key = key;
    for (const [value, text] of options) {
      const o = document.createElement('option');
      o.value = String(value); o.textContent = text;
      select.append(o);
    }
    select.addEventListener('change', () => {
      let v = select.value;
      if (numeric) v = parseFloat(v);
      this.settings.set(key, v);
    });
    ctrl.append(select);
    this.controls[key] = { type: 'select', input: select, numeric };
  }

  _addToggle(parent, { key, label, desc }) {
    const ctrl = this._optRow(parent, label, desc);
    const wrap = document.createElement('label');
    wrap.className = 'toggle';
    const input = document.createElement('input');
    input.type = 'checkbox'; input.dataset.key = key;
    const track = document.createElement('span'); track.className = 'track';
    const thumb = document.createElement('span'); thumb.className = 'thumb';
    wrap.append(input, track, thumb);
    input.addEventListener('change', () => { this.audio?.ui('click'); this.settings.set(key, input.checked); });
    ctrl.append(wrap);
    this.controls[key] = { type: 'toggle', input };
  }

  _addSection(parent, title) {
    const d = document.createElement('div');
    d.className = 'section-label';
    d.textContent = title;
    parent.append(d);
  }

  _buildGraphicsPane() {
    const p = $('#pane-graphics', this.root);
    const cards = PRESET_ORDER.map((name) => {
      const g = GRAPHICS_PRESETS[name];
      return `<button class="preset-card" data-preset="${name}">
        <span class="p-name">${esc(g.label)}</span>
        <span class="p-meta">${g.shadowQuality > 0 ? 'Shadows' : 'No shadows'} · ${g.postProcessing ? 'Post FX' : 'Direct'}</span>
        <span class="p-meta">${g.viewDistance} m view · ${g.targetFps} FPS target</span>
      </button>`;
    }).join('');
    p.innerHTML = `
      <div class="preset-grid" id="preset-grid">${cards}</div>
      <div class="preset-blurb" id="preset-blurb"></div>
      <div id="gfx-options"></div>`;
    $$('.preset-card', p).forEach((c) => c.addEventListener('click', () => {
      this.audio?.ui('click');
      this.settings.applyPreset(c.dataset.preset);
      this.setPresetState();
    }));
    const opts = $('#gfx-options', p);

    this._addSection(opts, 'Resolution & performance');
    this._addSlider(opts, { key: 'renderScale', label: 'Render scale', desc: 'Base internal resolution multiplier before dynamic scaling.', min: 0.5, max: 1.0, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` });
    this._addToggle(opts, { key: 'dynamicResolution', label: 'Dynamic resolution', desc: 'Adjusts internal resolution to hold the target frame rate.' });
    this._addSelect(opts, { key: 'targetFps', label: 'Target frame rate', desc: 'Goal used by dynamic resolution and adaptive quality.', numeric: true, options: [[30, '30 FPS'], [40, '40 FPS'], [50, '50 FPS'], [60, '60 FPS'], [90, '90 FPS'], [120, '120 FPS']] });
    this._addToggle(opts, { key: 'autoAdapt', label: 'Adaptive quality', desc: 'If the target frame rate cannot be held, step down one preset and show a notice.' });

    const cols = document.createElement('div');
    cols.className = 'grid-2';
    opts.append(cols);
    const left = document.createElement('div'), right = document.createElement('div');
    cols.append(left, right);

    this._addSection(left, 'World detail');
    this._addSelect(left, { key: 'terrainDetail', label: 'Terrain detail', desc: 'Quadtree mesh resolution and split distance.', numeric: true, options: TERRAIN_LABELS.map((l, i) => [i, l]) });
    this._addSlider(left, { key: 'viewDistance', label: 'View distance', desc: 'Terrain streaming & fog distance.', min: 700, max: 3200, step: 50, fmt: (v) => `${v} m` });
    this._addSlider(left, { key: 'vegetationDensity', label: 'Vegetation density', desc: 'Trees, bushes and rocks around the player.', min: 0.2, max: 1.2, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` });
    this._addSlider(left, { key: 'grassDensity', label: 'Grass tufts', desc: 'Near-field grass rendered around the car.', min: 0, max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` });
    this._addSelect(left, { key: 'textureQuality', label: 'Texture quality', desc: 'Anisotropic filtering of surface textures.', numeric: true, options: TEX_LABELS.map((l, i) => [i, l]) });

    this._addSection(right, 'Lighting & post');
    this._addSelect(right, { key: 'shadowQuality', label: 'Shadow quality', desc: 'Shadow map resolution & cascaded range.', numeric: true, options: SHADOW_LABELS.map((l, i) => [i, l]) });
    this._addSelect(right, { key: 'reflections', label: 'Reflections', desc: 'Environment map refresh rate for car paint.', numeric: true, options: REFL_LABELS.map((l, i) => [i, l]) });
    this._addSlider(right, { key: 'particles', label: 'Particles & effects', desc: 'Tyre smoke, dust, spray and rain density.', min: 0.25, max: 1.25, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` });
    this._addToggle(right, { key: 'postProcessing', label: 'Post-processing', desc: 'HDR composer chain for AO, bloom and motion blur.' });
    this._addToggle(right, { key: 'ao', label: 'Ambient occlusion', desc: 'SSAO pass (requires post-processing).' });
    this._addToggle(right, { key: 'bloom', label: 'Bloom', desc: 'Soft glow around bright highlights.' });
    this._addToggle(right, { key: 'motionBlur', label: 'Speed blur', desc: 'Radial motion blur at high speed.' });
    this._addToggle(right, { key: 'antiAliasing', label: 'Anti-aliasing · FXAA', desc: 'Fast approximate edge smoothing.' });
  }

  _buildAudioPane() {
    const p = $('#pane-audio', this.root);
    p.innerHTML = `<div id="audio-options"></div>`;
    const opts = $('#audio-options', p);
    this._addSection(opts, 'Mix');
    this._addSlider(opts, { key: 'masterVolume', label: 'Master volume', desc: 'Overall output level.', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` });
    this._addSlider(opts, { key: 'engineVolume', label: 'Engine & exhaust', desc: 'Procedural engine, intake and gear-shift audio.', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` });
    this._addSlider(opts, { key: 'tiresVolume', label: 'Tyres & surface', desc: 'Tyre scrub, off-road rumble, water and impacts.', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` });
    this._addSlider(opts, { key: 'ambienceVolume', label: 'Ambience & weather', desc: 'Wind, rain, river and valley atmosphere.', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` });
    this._addSlider(opts, { key: 'uiVolume', label: 'Interface tones', desc: 'Menu clicks, discovery chimes and alerts.', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` });
    this._addSection(opts, 'Output');
    this._addToggle(opts, { key: 'muted', label: 'Mute all audio', desc: 'Quick toggle with M in game.' });
  }

  _buildControlsPane() {
    const p = $('#pane-controls', this.root);
    p.innerHTML = `<div id="controls-options"></div>`;
    const opts = $('#controls-options', p);
    this._addSection(opts, 'Driving assists & camera');
    this._addSlider(opts, { key: 'steeringSensitivity', label: 'Steering sensitivity', desc: 'Scales keyboard and gamepad steering lock.', min: 0.6, max: 1.4, step: 0.05, fmt: (v) => `${v.toFixed(2)}×` });
    this._addSlider(opts, { key: 'gamepadDeadzone', label: 'Gamepad stick deadzone', desc: 'Ignored range around the centre of the left stick.', min: 0.05, max: 0.3, step: 0.01, fmt: (v) => v.toFixed(2) });
    this._addSlider(opts, { key: 'cameraShake', label: 'Camera shake', desc: 'Rumble, impacts and high-speed vibration.', min: 0, max: 2, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` });
    const cols = document.createElement('div'); cols.className = 'grid-2'; opts.append(cols);
    const left = document.createElement('div'), right = document.createElement('div'); cols.append(left, right);
    this._addSection(left, 'View & HUD');
    this._addSelect(left, { key: 'cameraMode', label: 'Default camera', options: Object.entries(CAMERA_LABELS) });
    this._addSelect(left, { key: 'units', label: 'Speed units', options: [['kmh', 'km/h'], ['mph', 'mph']] });
    this._addToggle(left, { key: 'showHud', label: 'Show HUD', desc: 'Speedometer, minimap and location.' });
    this._addToggle(left, { key: 'showFps', label: 'FPS counter', desc: 'Small frame-rate pill at the top right.' });
    this._addToggle(left, { key: 'showPerf', label: 'Performance overlay', desc: 'Detailed telemetry panel (toggle with F3).' });
    this._addToggle(left, { key: 'hints', label: 'Driving hints', desc: 'Key reminders beside the minimap.' });
    this._addSection(left, 'Touch');
    this._addSelect(left, { key: 'touchControls', label: 'On-screen touch controls', desc: 'Steering pad, pedals, handbrake and shortcuts for phones and tablets. Auto enables them as soon as the screen is touched.', options: [['auto', 'Auto (touch devices)'], ['on', 'Always on'], ['off', 'Off']] });

    this._addSection(right, 'Keyboard');
    right.insertAdjacentHTML('beforeend', `
      <div class="keys-grid">
        <div class="key-row"><span>Throttle</span><div class="ks"><kbd>W</kbd><kbd>↑</kbd></div></div>
        <div class="key-row"><span>Brake / Reverse</span><div class="ks"><kbd>S</kbd><kbd>↓</kbd></div></div>
        <div class="key-row"><span>Steer</span><div class="ks"><kbd>A</kbd><kbd>D</kbd><kbd>←</kbd><kbd>→</kbd></div></div>
        <div class="key-row"><span>Handbrake</span><div class="ks"><kbd>Space</kbd></div></div>
        <div class="key-row"><span>Camera</span><div class="ks"><kbd>C</kbd></div></div>
        <div class="key-row"><span>Recover car</span><div class="ks"><kbd>R</kbd></div></div>
        <div class="key-row"><span>Pause</span><div class="ks"><kbd>Esc</kbd><kbd>P</kbd></div></div>
        <div class="key-row"><span>HUD · Mute · Stats</span><div class="ks"><kbd>H</kbd><kbd>M</kbd><kbd>F3</kbd></div></div>
      </div>`);
    this._addSection(right, 'Gamepad (Xbox layout)');
    right.insertAdjacentHTML('beforeend', `
      <div class="keys-grid">
        <div class="key-row"><span>Steer</span><div class="ks"><kbd>Left stick</kbd></div></div>
        <div class="key-row"><span>Throttle</span><div class="ks"><kbd>RT</kbd></div></div>
        <div class="key-row"><span>Brake / Reverse</span><div class="ks"><kbd>LT</kbd></div></div>
        <div class="key-row"><span>Handbrake</span><div class="ks"><kbd>A</kbd><kbd>RB</kbd></div></div>
        <div class="key-row"><span>Camera</span><div class="ks"><kbd>Y</kbd></div></div>
        <div class="key-row"><span>Recover car</span><div class="ks"><kbd>B</kbd></div></div>
        <div class="key-row"><span>Pause</span><div class="ks"><kbd>Start</kbd></div></div>
        <div class="key-row"><span>HUD</span><div class="ks"><kbd>Back</kbd></div></div>
      </div>`);
  }

  _buildWorldPane() {
    const p = $('#pane-world', this.root);
    p.innerHTML = `
      <div class="about-blurb"><b>Aurelia Valley</b> is an original open world: the 4.9 km Kingsway Loop highway, Ridgeline Pass to Eagle's Rest, Old Mill Trail through Whisper Pines and the Mirrorwater river ford, Alder's Rest village and four working farms. All terrain, roads, car and audio are generated in code.</div>
      <div id="world-options"></div>
      <div class="section-label">Paint</div>
      <div class="paint-grid" id="paint-grid"></div>`;
    const opts = $('#world-options', p);
    this._addSlider(opts, { key: 'timeOfDay', label: 'Time of day', desc: 'Sun position, sky palette and lighting.', min: 0, max: 24, step: 0.25, fmt: (v) => `${pad2(Math.floor(v) % 24)}:${pad2(Math.floor((v % 1) * 60))}` });
    this._addToggle(opts, { key: 'dayCycle', label: 'Day / night cycle', desc: 'Slow automatic passage of time while driving (15 min per day).' });
    this._addSlider(opts, { key: 'cycleSpeed', label: 'Cycle speed', desc: 'How quickly the day passes when the cycle is on.', min: 0.25, max: 4, step: 0.25, fmt: (v) => `${v.toFixed(2)}×` });
    this._addSelect(opts, { key: 'weather', label: 'Weather', desc: 'Auto drifts between clear, cloudy and rain over time.', options: WEATHER_CYCLE.map((k) => [k, WEATHER_LABELS[k]]) });

    const grid = $('#paint-grid', p);
    grid.innerHTML = Object.entries(PAINTS).map(([key, pt]) => `
      <button class="paint-card" data-paint="${key}">
        <span class="sw" style="background:#${pt.color.toString(16).padStart(6, '0')}"></span>${esc(pt.label)}
      </button>`).join('');
    $$('.paint-card', grid).forEach((b) => b.addEventListener('click', () => {
      this.audio?.ui('click');
      this.settings.set('paint', b.dataset.paint);
    }));
  }

  _bindSettings() {
    this.settings.onChange(() => {
      this.syncSettings();
      this.setPresetState();
      this.syncCarCard();
    });
  }

  syncSettings() {
    for (const [key, c] of Object.entries(this.controls)) {
      const v = this.settings.get(key);
      if (c.type === 'range') {
        if (document.activeElement !== c.input || Math.abs(parseFloat(c.input.value) - v) > 1e-6) c.input.value = String(v);
        c.val.textContent = c.fmt ? c.fmt(v) : String(v);
      } else if (c.type === 'select') {
        c.input.value = String(v);
      } else if (c.type === 'toggle') {
        c.input.checked = !!v;
      }
    }
    $$('.paint-card', this.root).forEach((b) => b.classList.toggle('active', b.dataset.paint === this.settings.get('paint')));
  }

  setPresetState() {
    const preset = this.settings.get('qualityPreset');
    $$('.preset-card', this.root).forEach((c) => c.classList.toggle('active', c.dataset.preset === preset));
    const blurb = $('#preset-blurb', this.root);
    if (blurb) {
      const g = GRAPHICS_PRESETS[preset];
      const modified = Object.entries(GRAPHICS_PRESETS[preset]).some(([k, v]) => k !== 'label' && k !== 'blurb' && this.settings.get(k) !== v);
      const device = this.settings.detectedPreset;
      blurb.innerHTML = `${esc(g.blurb)}${modified ? ' <b>· custom tweaks active</b>' : ''} <b>· Recommended for your GPU: ${esc(GRAPHICS_PRESETS[device]?.label || device)}</b>`;
    }
    const gpu = $('#menu-gpu', this.root);
    if (gpu) gpu.innerHTML = `GPU · <b>${esc(this._shortGpu())}</b> · ${PRESETS_LABEL(this.settings.get('qualityPreset'))}`;
  }

  _shortGpu() {
    const raw = (typeof window !== 'undefined' && window.__kgGpuName) ? window.__kgGpuName : 'WebGL2 device';
    const m = raw.match(/ANGLE \([^,]*,\s*([^,]*),\s*([^,)]*)/);
    let s = m ? m[2] : raw;
    s = s.replace(/\(0x[0-9A-Fa-f]+\)/g, '').replace(/Direct3D.*$/i, '').replace(/OpenGL Engine/i, '').trim();
    if (!s) s = raw;
    return s.length > 44 ? s.slice(0, 42) + '…' : s;
  }

  syncCarCard() {
    const paint = PAINTS[this.settings.get('paint')] || PAINTS.copper;
    const pn = $('#menu-paint-name', this.root);
    if (pn) pn.textContent = paint.label;
    $$('.swatch', this.root).forEach((b) => b.classList.toggle('active', b.dataset.paint === this.settings.get('paint')));
    const t = this.settings.get('timeOfDay');
    let tLabel = 'Night';
    if (t >= 5.5 && t < 11) tLabel = 'Morning';
    else if (t >= 11 && t < 16.5) tLabel = 'Midday';
    else if (t >= 16.5 && t < 20.5) tLabel = 'Golden hour';
    const tl = $('#chip-time-lbl', this.root);
    if (tl) tl.textContent = tLabel;
    const wl = $('#chip-weather-lbl', this.root);
    if (wl) wl.textContent = WEATHER_LABELS[this.settings.get('weather') || 'auto'];
  }

  // ---------------------------------------------------------------------------
  // Modal & screens
  // ---------------------------------------------------------------------------
  openSettings(tab = 'graphics') {
    this.resetTouchControls();
    this.modalOpen = true;
    this.setTab(tab);
    this.syncSettings();
    this.el.modal.classList.remove('hidden');
    this.cb.onModalOpen?.(tab);
  }

  closeSettings() {
    if (!this.modalOpen) return;
    this.modalOpen = false;
    this.el.modal.classList.add('hidden');
    this.cb.onModalClose?.();
  }

  setTab(tab) {
    this.activeTab = tab;
    $$('.tab', this.el.modal).forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
    $$('.pane', this.el.modal).forEach((p) => p.classList.toggle('active', p.dataset.pane === tab));
  }

  setScreen(name) {
    this.screen = name;
    // Leaving the driving view always releases any held touch controls.
    if (name !== 'playing') this.resetTouchControls();
    this.el.loading.classList.toggle('hidden', name !== 'loading');
    this.el.menu.classList.toggle('hidden', name !== 'menu');
    this.el.hud.classList.toggle('hidden', name !== 'playing');
    this.el.pause.classList.toggle('hidden', name !== 'paused');
    if (name !== 'playing' && name !== 'paused') this.el.perf.classList.add('hidden');
    if (name === 'menu') { this.syncCarCard(); this.setPresetState(); }
  }

  setLoading(label, frac) {
    const f = clamp(frac, 0, 1);
    const fill = $('#load-fill', this.root), lbl = $('#load-label', this.root), pct = $('#load-pct', this.root);
    if (fill) fill.style.width = `${Math.round(f * 100)}%`;
    if (lbl) lbl.textContent = label;
    if (pct) pct.textContent = `${Math.round(f * 100)}%`;
    const gpu = $('#load-gpu', this.root);
    if (gpu) gpu.textContent = `WebGL2 · ${this._shortGpu()} · ${PRESETS_LABEL(this.settings.get('qualityPreset'))}`;
    const tip = $('#load-tip', this.root);
    if (tip && !tip.dataset.set) {
      tip.dataset.set = '1';
      tip.innerHTML = '<b>Tip</b> · Hold Space with steering input to swing the tail out, then feather the throttle to hold a drift.';
    }
  }

  // ---------------------------------------------------------------------------
  // HUD
  // ---------------------------------------------------------------------------
  initMinimap(roads, pois) {
    this.mm = { pois: pois || [] };
    this.mmRoads = roads.roads.map((r) => {
      const step = r.id === 'kingsway' ? 3 : 2;
      const pts = [];
      for (let i = 0; i < r.sampleCount; i += step) pts.push([r.samples[i].x, r.samples[i].z]);
      pts.push([r.samples[r.sampleCount - 1].x, r.samples[r.sampleCount - 1].z]);
      return { kind: r.kind, pts };
    });
  }

  drawMinimap(px, pz, yaw, discovered) {
    if (!this.mmRoads || !this._mmCtx) return;
    const ctx = this._mmCtx;
    const S = 336, cx = 168, cy = 168, R = 160;
    const sy = Math.sin(yaw), cyw = Math.cos(yaw);
    const scale = R / 1000;
    const fwdX = -sy, fwdZ = -cyw, leftX = -cyw, leftZ = sy;
    const tx = (wx, wz) => {
      const dx = wx - px, dz = wz - pz;
      const along = dx * fwdX + dz * fwdZ;
      const leftD = dx * leftX + dz * leftZ;
      return [cx - leftD * scale, cy - along * scale];
    };
    ctx.clearRect(0, 0, S, S);
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
    const bg = ctx.createRadialGradient(cx, cy, 12, cx, cy, R);
    bg.addColorStop(0, 'rgba(26, 33, 38, 0.92)'); bg.addColorStop(1, 'rgba(10, 14, 16, 0.94)');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, S, S);
    // Subtle range rings.
    ctx.strokeStyle = 'rgba(255,255,255,0.045)'; ctx.lineWidth = 1.5;
    for (const rr of [R * 0.5, R * 0.82]) { ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.stroke(); }
    // Roads.
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const r of this.mmRoads) {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < r.pts.length; i++) {
        const [wx, wz] = r.pts[i];
        const dx = wx - px, dz = wz - pz;
        if (dx * dx + dz * dz > 1700 * 1700) { started = false; continue; }
        const [mx, my] = tx(wx, wz);
        if (!started) { ctx.moveTo(mx, my); started = true; } else ctx.lineTo(mx, my);
      }
      if (r.kind === 'highway') { ctx.strokeStyle = 'rgba(240, 230, 210, 0.92)'; ctx.lineWidth = 6; }
      else if (r.kind === 'pass') { ctx.strokeStyle = 'rgba(104, 196, 208, 0.9)'; ctx.lineWidth = 4.2; }
      else if (r.kind === 'lane') { ctx.strokeStyle = 'rgba(206, 196, 176, 0.82)'; ctx.lineWidth = 3.6; }
      else { ctx.strokeStyle = 'rgba(206, 164, 108, 0.86)'; ctx.lineWidth = 3.2; ctx.setLineDash([7, 6]); }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Points of interest.
    for (const poi of this.mm.pois) {
      const dx = poi.x - px, dz = poi.z - pz;
      if (dx * dx + dz * dz > 1080 * 1080) continue;
      const [mx, my] = tx(poi.x, poi.z);
      const known = discovered && discovered.has(poi.id);
      ctx.save();
      ctx.translate(mx, my); ctx.rotate(Math.PI / 4);
      ctx.fillStyle = known ? '#f2a25e' : 'rgba(190, 200, 208, 0.75)';
      ctx.fillRect(-5, -5, 10, 10);
      ctx.restore();
      ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 1.5; ctx.save(); ctx.translate(mx, my); ctx.rotate(Math.PI / 4); ctx.strokeRect(-5, -5, 10, 10); ctx.restore();
    }
    ctx.restore();
    // Inner rim.
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = 2; ctx.stroke();
    // North marker on the ring.
    const nx = cx + Math.sin(yaw) * (R - 19), ny = cy - Math.cos(yaw) * (R - 19);
    ctx.beginPath(); ctx.arc(nx, ny, 12, 0, Math.PI * 2); ctx.fillStyle = 'rgba(8,10,12,0.9)'; ctx.fill();
    ctx.strokeStyle = 'rgba(242,162,94,0.75)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = '#f2a25e'; ctx.font = '700 18px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny + 1);
    // Player arrow pointing up (heading is always screen-up).
    ctx.save();
    ctx.translate(cx, cy);
    ctx.shadowColor = 'rgba(242, 162, 94, 0.8)'; ctx.shadowBlur = 12;
    ctx.fillStyle = '#f6b071';
    ctx.beginPath(); ctx.moveTo(0, -15); ctx.lineTo(10, 11); ctx.lineTo(0, 5); ctx.lineTo(-10, 11); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgba(15, 10, 5, 0.85)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(cx, cy - 15); ctx.lineTo(cx + 10, cy + 11); ctx.lineTo(cx, cy + 5); ctx.lineTo(cx - 10, cy + 11); ctx.closePath(); ctx.stroke();
  }

  // h: { speed, speedUnit, gear, rpm, rpmNorm, throttle, brake, handbrake, location, area, surface, weather, time, cameraMode, fps, preset, showFps, showHud }
  updateHud(h) {
    const e = this.hudEls;
    if (!e || !h) return;
    e.speed.textContent = String(Math.round(h.speed));
    if (e.speedUnit.textContent !== h.speedUnit) e.speedUnit.textContent = h.speedUnit;
    e.gear.textContent = h.gear;
    const rpm = clamp(h.rpm, 0, 8000);
    const frac = rpm / 8000;
    const dash = Math.max(0, Math.min(100, frac * 100));
    e.rpmArc.setAttribute('stroke-dasharray', `${dash.toFixed(1)} 100`);
    e.rpmArc.style.stroke = rpm > 7300 ? '#ff3b2e' : '';
    const spdDash = Math.min(100, (Math.abs(h.speedKmh) || 0) / 310 * 100);
    e.speedArc.setAttribute('stroke-dasharray', `${spdDash.toFixed(1)} 100`);
    e.needle.setAttribute('transform', `rotate(${(A0 + frac * 270).toFixed(1)} 120 120)`);
    e.thr.style.width = `${Math.round(clamp(h.throttle, 0, 1) * 100)}%`;
    e.brk.style.width = `${Math.round(clamp(h.brake, 0, 1) * 100)}%`;
    e.handbrake.classList.toggle('on', !!h.handbrake);
    if (e.location.textContent !== h.location) e.location.textContent = h.location;
    if (e.surface.textContent !== h.surface) e.surface.textContent = h.surface;
    if (e.area.textContent !== h.area) e.area.textContent = h.area;
    e.surface.style.borderColor = h.onRoad ? 'rgba(224,138,74,0.45)' : 'rgba(255,255,255,0.16)';
    const env = `${h.time} · ${h.weather}`;
    if (e.env.textContent !== env) e.env.textContent = env;
    // FPS pill.
    e.fpsPill.classList.toggle('hidden', !h.showFps);
    e.fpsNum.textContent = String(Math.round(h.fps));
    const pillCls = h.fps >= (h.targetFps || 30) * 0.92 ? '' : h.fps >= (h.targetFps || 30) * 0.62 ? 'mid' : 'low';
    e.fpsPill.classList.toggle('mid', pillCls === 'mid');
    e.fpsPill.classList.toggle('low', pillCls === 'low');
    if (e.fpsPreset.textContent !== h.preset) e.fpsPreset.textContent = h.preset;
    e.hints.classList.toggle('hidden', !h.showHints);
    e.vignette.style.opacity = String(clamp((Math.abs(h.speedKmh) - 95) / 150, 0, 0.85) * (h.speedVignette === false ? 0 : 1));
    this.el.hud.classList.toggle('hud-off', !h.showHud);
  }

  // Keep the time-of-day slider in sync with the in-game day/night cycle.
  syncWorldClock(hour) {
    const c = this.controls.timeOfDay;
    if (!c) return;
    if (document.activeElement === c.input) return;
    c.input.value = String(hour);
    c.val.textContent = c.fmt ? c.fmt(hour) : String(hour);
  }

  setGpuInfo(gpu) {
    this.gpuInfo = gpu;
    this.setPresetState();
  }

  updatePerf(d) {
    const grid = $('#perf-grid', this.root);
    if (!grid) return;
    const ee = this.el.perf;
    const show = !!d.show;
    ee.classList.toggle('hidden', !show);
    if (!show) return;
    $('#perf-gpu', this.root).textContent = d.gpu || '';
    const row = (k, v) => `<span>${esc(k)}</span><b>${v}</b>`;
    const fpsClass = d.fps >= 50 ? '#86d882' : d.fps >= 30 ? '#f2b24b' : '#e8584d';
    grid.innerHTML = [
      row('FPS', `<span style="color:${fpsClass}">${d.fps.toFixed(0)}</span> · ${d.avgMs.toFixed(1)} ms avg · ${d.p1Ms.toFixed(1)} ms peak`),
      row('Target', `${d.targetFps} FPS · dynamic ×${(d.dynamicScale * 100).toFixed(0)}% · ${esc(d.presetLabel)}`),
      row('Render', `${d.width}×${d.height} · DPR ${d.pixelRatio.toFixed(2)}`),
      row('Draw calls', `${d.calls} · ${(d.triangles / 1000).toFixed(1)}k tris`),
      row('GPU memory', `${d.geometries} geo · ${d.textures} tex · ${d.programs} programs`),
      row('Terrain', `${d.leaves} leaves · ${d.cached} cached · q${d.queued}`),
      row('Scenery', `${d.trees} trees · ${d.rocks} rocks · ${d.bushes} bushes · ${d.grass} grass`),
      row('Particles', `${d.particlesActive}/${d.particlesBudget} · skids ${d.skids}`),
      row('Physics', `${d.colliders} near colliders · ${d.surface}`),
      row('World', `${d.timeStr} · ${d.weather} · wet ${(d.wetness * 100).toFixed(0)}%`),
    ].join('');
    // Frame-time graph.
    const cv = $('#perf-graph', this.root);
    const ctx = this._perfCtx;
    const W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fillRect(0, 0, W, 1);
    const hist = d.history || [];
    const n = hist.length;
    if (n > 0) {
      const bw = W / 120;
      const maxMs = 50;
      for (let i = 0; i < n; i++) {
        const ms = hist[i];
        const hgt = Math.max(1, Math.min(1, ms / maxMs) * (H - 2));
        ctx.fillStyle = ms > 33.4 ? '#e8584d' : ms > 21 ? '#f2b24b' : ms > 15.5 ? '#3fb6c4' : '#6fcf8a';
        ctx.fillRect(i * bw, H - hgt, Math.max(1, bw - 0.6), hgt);
      }
      // Target line.
      const ty = H - Math.min(1, (1000 / (d.targetFps || 30)) / maxMs) * (H - 2);
      ctx.fillStyle = 'rgba(243,239,230,0.35)';
      ctx.fillRect(0, ty, W, 1);
    }
  }

  toast(title, sub = '', kind = 'info', ms = 4200, icon = '') {
    const wrap = this.el.toasts;
    if (!wrap) return;
    while (wrap.children.length >= 3) wrap.firstChild.remove();
    const t = document.createElement('div');
    t.className = `toast ${kind}`;
    const ico = icon || (kind === 'good' ? 'Discovered' : kind === 'warn' ? 'Notice' : kind === 'teal' ? 'Update' : 'Info');
    t.innerHTML = `<div class="t-ico">${esc(ico)}</div><div class="t-txt"><div class="t-title">${esc(title)}</div>${sub ? `<div class="t-sub">${esc(sub)}</div>` : ''}</div>`;
    wrap.append(t);
    setTimeout(() => {
      t.classList.add('out');
      setTimeout(() => t.remove(), 380);
    }, ms);
  }

  setPauseLocation(text) {
    const el = $('#pause-loc', this.root);
    if (el) el.textContent = text;
  }
}

function PRESETS_LABEL(name) {
  return (GRAPHICS_PRESETS[name] && GRAPHICS_PRESETS[name].label) || name;
}
