// Procedural canvas textures: asphalt, gravel, terrain detail, facades, roofs,
// particles and UI/world utilities. No external image assets are required.

import * as THREE from 'three';

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function toTexture(canvas, { repeat = true, srgb = true, anisotropy = 1, wrapT = null } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = (wrapT || (repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping));
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function makeDetailTexture(anisotropy = 1) {
  const S = 256;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const r = rng(7711);
  ctx.fillStyle = '#d9d9d9';
  ctx.fillRect(0, 0, S, S);
  // Soft blotches for macro variation.
  for (let i = 0; i < 90; i++) {
    const x = r() * S, y = r() * S, rad = 8 + r() * 34;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const v = 190 + Math.floor(r() * 70);
    g.addColorStop(0, `rgba(${v},${v},${v},0.28)`);
    g.addColorStop(1, 'rgba(200,200,200,0)');
    ctx.fillStyle = g;
    // Wrap around edges by drawing 9 copies near borders.
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      if (x + ox + rad < 0 || x + ox - rad > S || y + oy + rad < 0 || y + oy - rad > S) continue;
      ctx.save(); ctx.translate(ox, oy);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }
  // Fine grain: speckles & flecks.
  const img = ctx.getImageData(0, 0, S, S);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * 34;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
  for (let i = 0; i < 420; i++) {
    const x = r() * S, y = r() * S;
    const g = 130 + Math.floor(r() * 100);
    ctx.fillStyle = `rgba(${g},${g},${g},0.3)`;
    ctx.fillRect(x, y, 1 + r() * 2.5, 1 + r() * 2.5);
  }
  return toTexture(c, { repeat: true, srgb: true, anisotropy });
}

function noiseFill(ctx, w, h, seed, base, amp, count) {
  const r = rng(seed);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * amp;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
  for (let i = 0; i < count; i++) {
    const x = r() * w, y = r() * h;
    const g = r() < 0.5 ? 30 + Math.floor(r() * 50) : 130 + Math.floor(r() * 80);
    ctx.fillStyle = `rgba(${g},${g},${g + 4},${0.12 + r() * 0.3})`;
    const s = 0.8 + r() * 1.8;
    ctx.fillRect(x, y, s, s);
  }
}

function wornLine(ctx, x, y0, y1, width, color, alpha, seed, dash = null) {
  const r = rng(seed);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'butt';
  if (dash) ctx.setLineDash(dash);
  ctx.lineWidth = width;
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(x, y0);
  ctx.lineTo(x, y1);
  ctx.stroke();
  ctx.setLineDash([]);
  // Worn patches: paint small asphalt-coloured chips over the stripe.
  ctx.globalAlpha = 0.55;
  for (let i = 0; i < 40; i++) {
    const yy = y0 + r() * (y1 - y0);
    ctx.fillStyle = 'rgba(58,60,64,0.9)';
    ctx.fillRect(x - width * 0.6 + r() * width * 1.2, yy, width * 0.55, 2 + r() * 9);
  }
  ctx.restore();
}

function wearMarks(ctx, w, h, seed, count = 26) {
  const r = rng(seed);
  // Dark tar seams / cracks.
  ctx.strokeStyle = 'rgba(18,19,21,0.35)';
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 8; i++) {
    let x = r() * w, y = r() * h;
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let k = 0; k < 6; k++) { x += (r() - 0.5) * 26; y += 8 + r() * 24; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  // Repair patches.
  for (let i = 0; i < 5; i++) {
    const x = r() * w, y = r() * h;
    ctx.fillStyle = `rgba(${r() < 0.5 ? '20,22,24' : '105,108,112'},0.18)`;
    ctx.fillRect(x, y, 20 + r() * 60, 22 + r() * 80);
  }
  // Tyre-polished darker bands.
  ctx.fillStyle = 'rgba(14,15,17,0.14)';
  ctx.fillRect(w * 0.2, 0, w * 0.14, h);
  ctx.fillRect(w * 0.66, 0, w * 0.14, h);
}

export function makeAsphaltTexture(style = 'highway', anisotropy = 1) {
  const W = 256, H = 512;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  noiseFill(ctx, W, H, 1201, '#3a3c40', 26, 5200);
  wearMarks(ctx, W, H, 99);
  if (style === 'highway') {
    wornLine(ctx, W * 0.05, 0, H, W * 0.017, '#e5e7e2', 0.82, 11);
    wornLine(ctx, W * 0.95, 0, H, W * 0.017, '#e5e7e2', 0.82, 12);
    wornLine(ctx, W * 0.487, 0, H, W * 0.011, '#e2b43b', 0.88, 13);
    wornLine(ctx, W * 0.513, 0, H, W * 0.011, '#e2b43b', 0.88, 14);
  } else if (style === 'pass') {
    wornLine(ctx, W * 0.04, 0, H, W * 0.02, '#e5e7e2', 0.78, 15);
    wornLine(ctx, W * 0.96, 0, H, W * 0.02, '#e5e7e2', 0.78, 16);
    wornLine(ctx, W * 0.5, 0, H, W * 0.022, '#e2b43b', 0.85, 17, [44, 50]);
  } else {
    // Village lane: no centre line, faint worn edges.
    wornLine(ctx, W * 0.055, 0, H, W * 0.014, '#cfd2cc', 0.32, 18);
    wornLine(ctx, W * 0.945, 0, H, W * 0.014, '#cfd2cc', 0.32, 19);
    // A few subtle cracks/patches extra.
    wearMarks(ctx, W, H, 131, 10);
  }
  return toTexture(c, { repeat: true, srgb: true, anisotropy });
}

export function makeGravelTexture(anisotropy = 1) {
  const W = 256, H = 512;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const r = rng(5521);
  noiseFill(ctx, W, H, 411, '#8c7c62', 34, 2400);
  // Loose stones.
  for (let i = 0; i < 1700; i++) {
    const x = r() * W, y = r() * H, s = 1.2 + r() * 4.2;
    const g = 98 + Math.floor(r() * 92);
    ctx.fillStyle = `rgba(${g + 8},${g},${g - 14},${0.25 + r() * 0.45})`;
    ctx.beginPath();
    ctx.ellipse(x, y, s, s * (0.6 + r() * 0.5), r() * 3.14, 0, Math.PI * 2);
    ctx.fill();
  }
  // Two worn wheel tracks + grassy centre strip hint.
  const grad = (x0, x1) => {
    const g = ctx.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, 'rgba(60,52,40,0)');
    g.addColorStop(0.5, 'rgba(60,52,40,0.28)');
    g.addColorStop(1, 'rgba(60,52,40,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x0, 0, x1 - x0, H);
  };
  grad(W * 0.16, W * 0.42);
  grad(W * 0.58, W * 0.84);
  // Edge darker gravel/mud.
  const eg = ctx.createLinearGradient(0, 0, W, 0);
  eg.addColorStop(0, 'rgba(70,60,44,0.55)');
  eg.addColorStop(0.09, 'rgba(80,68,50,0)');
  eg.addColorStop(0.91, 'rgba(80,68,50,0)');
  eg.addColorStop(1, 'rgba(70,60,44,0.55)');
  ctx.fillStyle = eg; ctx.fillRect(0, 0, W, H);
  return toTexture(c, { repeat: true, srgb: true, anisotropy });
}

export function makeFacadeTexture(anisotropy = 1, style = 'house') {
  const W = 256, H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const r = rng(style === 'house' ? 812 : 913);
  if (style === 'house') {
    // Warm limewashed plaster.
    noiseFill(ctx, W, H, 71, '#d9c8a8', 18, 1000);
    // Timber frame.
    ctx.fillStyle = '#4a382a';
    ctx.fillRect(0, 0, 10, H); ctx.fillRect(W - 10, 0, 10, H);
    ctx.fillRect(0, 0, W, 11); ctx.fillRect(0, H - 12, W, 12); ctx.fillRect(0, H * 0.52 - 4, W, 8);
    ctx.fillRect(W * 0.5 - 5, 0, 10, H);
    // Windows (2x2).
    const win = (x, y, w, h) => {
      ctx.fillStyle = '#3a2c22'; ctx.fillRect(x - 4, y - 4, w + 8, h + 8);
      const gl = ctx.createLinearGradient(x, y, x + w, y + h);
      gl.addColorStop(0, '#27394d'); gl.addColorStop(0.55, '#4c6880'); gl.addColorStop(1, '#1e2c3a');
      ctx.fillStyle = gl; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#d9d2c2'; ctx.fillRect(x + w * 0.5 - 1.5, y, 3, h); ctx.fillRect(x, y + h * 0.5 - 1.5, w, 3);
      ctx.fillStyle = '#e6e0d2'; ctx.fillRect(x - 5, y + h + 4, w + 10, 5); // sill
    };
    win(W * 0.13, H * 0.12, W * 0.2, H * 0.24);
    win(W * 0.63, H * 0.12, W * 0.2, H * 0.24);
    win(W * 0.13, H * 0.64, W * 0.2, H * 0.24);
    win(W * 0.63, H * 0.64, W * 0.2, H * 0.24);
    // Door.
    ctx.fillStyle = '#5e3c24'; ctx.fillRect(W * 0.42, H * 0.62, W * 0.16, H * 0.37);
    ctx.fillStyle = '#c9a45a'; ctx.beginPath(); ctx.arc(W * 0.55, H * 0.82, 3, 0, 6.3); ctx.fill();
  } else {
    // Barn: weathered timber boards.
    noiseFill(ctx, W, H, 72, '#6e3423', 22, 700);
    for (let x = 0; x < W; x += 18) {
      ctx.fillStyle = 'rgba(30,14,10,0.38)';
      ctx.fillRect(x, 0, 2, H);
      ctx.fillStyle = `rgba(255,200,160,${0.04 + r() * 0.05})`;
      ctx.fillRect(x + 2, 0, 14, H);
    }
    ctx.fillStyle = '#e4dccb'; // big sliding door frame
    ctx.fillRect(W * 0.32, H * 0.42, W * 0.36, H * 0.56);
    ctx.fillStyle = '#7d3f28';
    ctx.fillRect(W * 0.34, H * 0.44, W * 0.32, H * 0.52);
    ctx.strokeStyle = '#e4dccb'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(W * 0.34, H * 0.44); ctx.lineTo(W * 0.66, H * 0.96); ctx.moveTo(W * 0.66, H * 0.44); ctx.lineTo(W * 0.34, H * 0.96); ctx.stroke();
    ctx.fillStyle = '#2c1c12'; ctx.fillRect(W * 0.42, H * 0.12, W * 0.16, H * 0.18);
  }
  return toTexture(c, { repeat: false, srgb: true, anisotropy });
}

export function makeRoofTexture(anisotropy = 1) {
  const W = 128, H = 128;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const r = rng(442);
  ctx.fillStyle = '#8a4632'; ctx.fillRect(0, 0, W, H);
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const x = col * 16 + (row % 2 ? 8 : 0);
      const shade = 0.8 + r() * 0.4;
      ctx.fillStyle = `rgb(${Math.floor(138 * shade)},${Math.floor(70 * shade)},${Math.floor(50 * shade)})`;
      ctx.fillRect(x - 8, row * 16, 15, 14);
    }
    ctx.fillStyle = 'rgba(20,10,8,0.35)';
    ctx.fillRect(0, row * 16 + 14, W, 2);
  }
  return toTexture(c, { repeat: true, srgb: true, anisotropy });
}

export function makeParticleTexture() {
  const S = 64;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.65)');
  g.addColorStop(0.75, 'rgba(255,255,255,0.16)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeGlowTexture() {
  const S = 128;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.2, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.25)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeSignTexture(text, bg = '#1c2a22', fg = '#f2ede0', sub = '') {
  const W = 256, H = 160;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = fg; ctx.lineWidth = 5; ctx.strokeRect(9, 9, W - 18, H - 18);
  ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = 'bold 46px "Arial Narrow", Arial, sans-serif';
  ctx.fillText(text, W / 2, sub ? H * 0.42 : H * 0.52);
  if (sub) { ctx.font = '600 22px Arial, sans-serif'; ctx.fillText(sub, W / 2, H * 0.72); }
  return toTexture(c, { repeat: false, srgb: true });
}
