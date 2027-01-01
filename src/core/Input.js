// Keyboard + Xbox-compatible gamepad + on-screen touch input with analog
// steering/throttle/brake. steer: +1 = left, -1 = right. throttle/brake: 0..1.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const approach = (cur, target, maxDelta) => {
  const d = target - cur;
  if (Math.abs(d) <= maxDelta) return target;
  return cur + Math.sign(d) * maxDelta;
};

const KEY_MAP = {
  KeyW: 'up', ArrowUp: 'up',
  KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  Space: 'handbrake',
  KeyC: 'camera',
  KeyR: 'reset',
  Escape: 'pause', KeyP: 'pause',
  KeyH: 'hud',
  F3: 'perf',
  KeyM: 'mute',
  Enter: 'confirm',
};

export class Input {
  constructor(settings) {
    this.settings = settings;
    this.keys = new Set();
    this.actions = new Set();
    this.state = {
      throttle: 0, brake: 0, steer: 0, handbrake: false,
      gamepadConnected: false, gamepadName: '', usingGamepad: false, usingTouch: false,
      rawThrottle: 0, rawBrake: 0, rawSteer: 0,
    };
    this._kbSteer = 0;
    this._kbThrottle = 0;
    this._kbBrake = 0;
    this._padPrev = {};
    this._bound = false;
    this._handbrakePrev = false;
    // Touch channel (written by the on-screen controls, merged in update()).
    this._touch = { active: false, steer: 0, throttle: 0, brake: 0, handbrake: false };
    this._tSteer = 0;
    this._tThrottle = 0;
    this._tBrake = 0;
  }

  attach(target = window) {
    if (this._bound) return;
    this._bound = true;
    this._onKeyDown = (e) => {
      const code = e.code;
      const action = KEY_MAP[code];
      if (!action) return;
      // F3 / arrows / space must not scroll or trigger browser behaviours.
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F3'].includes(code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(code);
      this.actions.add(action);
      if (action === 'hud') this.actions.add('hud');
    };
    this._onKeyUp = (e) => {
      this.keys.delete(e.code);
    };
    this._onBlur = () => {
      this.keys.clear();
      this.clearTouch();
    };
    this._onGamepad = (e) => {
      const pad = e.gamepad;
      this.state.gamepadConnected = !!pad && e.type === 'gamepadconnected';
      this.state.gamepadName = pad ? pad.id : '';
      if (e.type === 'gamepadconnected' && this.onGamepadChange) this.onGamepadChange(true, pad.id);
      if (e.type === 'gamepaddisconnected' && this.onGamepadChange) this.onGamepadChange(false, '');
    };
    target.addEventListener('keydown', this._onKeyDown);
    target.addEventListener('keyup', this._onKeyUp);
    target.addEventListener('blur', this._onBlur);
    window.addEventListener('gamepadconnected', this._onGamepad);
    window.addEventListener('gamepaddisconnected', this._onGamepad);
    // A gamepad may already be connected before listeners attach.
    if (navigator.getGamepads) {
      const pads = navigator.getGamepads();
      for (const p of pads) {
        if (p && p.connected) {
          this.state.gamepadConnected = true;
          this.state.gamepadName = p.id;
        }
      }
    }
  }

  detach() {
    if (!this._bound) return;
    this._bound = false;
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    window.removeEventListener('gamepadconnected', this._onGamepad);
    window.removeEventListener('gamepaddisconnected', this._onGamepad);
  }

  consume(action) {
    if (this.actions.has(action)) {
      this.actions.delete(action);
      return true;
    }
    return false;
  }

  clearActions() {
    this.actions.clear();
  }

  queueAction(action) {
    this.actions.add(action);
  }

  // Called by the on-screen touch controls whenever a finger goes down/up/moves.
  setTouch(next) {
    const t = this._touch;
    if (!next || !next.active) {
      t.active = false; t.steer = 0; t.throttle = 0; t.brake = 0; t.handbrake = false;
      return;
    }
    t.active = true;
    t.steer = clamp(Number(next.steer) || 0, -1, 1);
    t.throttle = clamp(Number(next.throttle) || 0, 0, 1);
    t.brake = clamp(Number(next.brake) || 0, 0, 1);
    t.handbrake = !!next.handbrake;
  }

  clearTouch() {
    this.setTouch(null);
  }

  _pollGamepad() {
    let steer = 0, throttle = 0, brake = 0, handbrake = false;
    let camPressed = false, pausePressed = false, resetPressed = false, hudPressed = false;
    if (navigator.getGamepads) {
      const pads = navigator.getGamepads();
      let pad = null;
      for (const p of pads) {
        if (p && p.connected) { pad = p; break; }
      }
      if (pad) {
        this.state.gamepadConnected = true;
        this.state.gamepadName = pad.id;
        const ax = pad.axes[0] || 0;
        const dz = Math.max(0.02, this.settings.get('gamepadDeadzone') || 0.14);
        let sx = Math.abs(ax) < dz ? 0 : (Math.abs(ax) - dz) / (1 - dz) * Math.sign(ax);
        sx = Math.sign(sx) * Math.pow(Math.abs(sx), 1.35);
        steer = -sx; // stick left (negative axis) = steer left (+1)
        const rt = pad.buttons[7] ? pad.buttons[7].value : 0;
        const lt = pad.buttons[6] ? pad.buttons[6].value : 0;
        throttle = rt > 0.03 ? rt : 0;
        brake = lt > 0.03 ? lt : 0;
        // D-pad fallback.
        if (pad.buttons[14] && pad.buttons[14].pressed) steer = 1;
        if (pad.buttons[15] && pad.buttons[15].pressed) steer = -1;
        if (pad.buttons[12] && pad.buttons[12].pressed) throttle = 1;
        if (pad.buttons[13] && pad.buttons[13].pressed) brake = 1;
        handbrake = !!(pad.buttons[0] && pad.buttons[0].pressed) || !!(pad.buttons[5] && pad.buttons[5].pressed);
        const btn = (i) => !!(pad.buttons[i] && pad.buttons[i].pressed);
        if (btn(3) && !this._padPrev[3]) camPressed = true;
        if (btn(9) && !this._padPrev[9]) pausePressed = true;
        if (btn(1) && !this._padPrev[1]) resetPressed = true;
        if (btn(8) && !this._padPrev[8]) hudPressed = true;
        for (let i = 0; i < pad.buttons.length; i++) this._padPrev[i] = !!(pad.buttons[i] && pad.buttons[i].pressed);
      } else {
        this.state.gamepadConnected = false;
      }
    }
    if (camPressed) this.actions.add('camera');
    if (pausePressed) this.actions.add('pause');
    if (resetPressed) this.actions.add('reset');
    if (hudPressed) this.actions.add('hud');
    return { steer, throttle, brake, handbrake };
  }

  update(dt) {
    const k = this.keys;
    const pad = this._pollGamepad();
    // Keep control ramps frame-rate independent and safe after a long hitch.
    const step = clamp(dt, 0, 0.05);
    const kbSteerTarget = ((k.has('KeyA') || k.has('ArrowLeft')) ? 1 : 0) - ((k.has('KeyD') || k.has('ArrowRight')) ? 1 : 0);
    const kbThrottleTarget = (k.has('KeyW') || k.has('ArrowUp')) ? 1 : 0;
    const kbBrakeTarget = (k.has('KeyS') || k.has('ArrowDown')) ? 1 : 0;
    const kbHandbrake = k.has('Space');

    const rateUp = 4.4 * (this.settings.get('steeringSensitivity') || 1);
    const rateDown = 6.5;
    this._kbSteer = approach(this._kbSteer, kbSteerTarget, (kbSteerTarget !== 0 ? rateUp : rateDown) * step);
    this._kbThrottle = approach(this._kbThrottle, kbThrottleTarget, (kbThrottleTarget > 0 ? 5.5 : 8) * step);
    this._kbBrake = approach(this._kbBrake, kbBrakeTarget, (kbBrakeTarget > 0 ? 6.5 : 9) * step);

    // --- Touch channel: analog steer, ramped pedals, instant handbrake --------
    const t = this._touch;
    const tSteerTarget = t.active ? t.steer : 0;
    const ste = this._tSteer;
    const recentring = tSteerTarget === 0 || Math.abs(tSteerTarget) < Math.abs(ste) || (ste !== 0 && Math.sign(tSteerTarget) !== Math.sign(ste));
    this._tSteer = approach(ste, tSteerTarget, (recentring ? 13 : 9.5) * step);
    const tThrTarget = t.active ? t.throttle : 0;
    this._tThrottle = approach(this._tThrottle, tThrTarget, (tThrTarget > this._tThrottle ? 7.5 : 11) * step);
    const tBrkTarget = t.active ? t.brake : 0;
    this._tBrake = approach(this._tBrake, tBrkTarget, (tBrkTarget > this._tBrake ? 9 : 12) * step);
    const touchHandbrake = t.active && t.handbrake;

    const anyPad = Math.abs(pad.steer) > 0.001 || pad.throttle > 0.01 || pad.brake > 0.01 || pad.handbrake;
    const anyKb = kbSteerTarget !== 0 || kbThrottleTarget > 0 || kbBrakeTarget > 0 || kbHandbrake;
    const anyTouch = t.active && (Math.abs(t.steer) > 0.001 || t.throttle > 0.01 || t.brake > 0.01 || t.handbrake ||
      Math.abs(this._tSteer) > 0.01 || this._tThrottle > 0.01 || this._tBrake > 0.01);
    if (anyPad) { this.state.usingGamepad = true; this.state.usingTouch = false; }
    else if (anyKb) { this.state.usingGamepad = false; this.state.usingTouch = false; }
    else if (anyTouch) { this.state.usingGamepad = false; this.state.usingTouch = true; }

    const s = this.state;
    s.rawSteer = clamp(this._kbSteer + this._tSteer, -1, 1);
    s.rawThrottle = Math.min(1, this._kbThrottle + this._tThrottle);
    s.rawBrake = Math.min(1, this._kbBrake + this._tBrake);
    s.steer = clamp(this._kbSteer + pad.steer + this._tSteer, -1, 1);
    s.throttle = Math.min(1, this._kbThrottle + pad.throttle + this._tThrottle);
    s.brake = Math.min(1, this._kbBrake + pad.brake + this._tBrake);
    s.handbrake = kbHandbrake || pad.handbrake || touchHandbrake;
    s.touchActive = anyTouch;
    return s;
  }
}
