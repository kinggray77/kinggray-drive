// KINGGRAY DRIVE — entry point.
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import './style.css';
import { Game } from './Game.js';

function showFatal(err) {
  console.error('KINGGRAY DRIVE failed to start', err);
  let box = document.getElementById('fatal-error');
  if (!box) {
    box = document.createElement('div');
    box.id = 'fatal-error';
    box.style.cssText = 'position:fixed;inset:0;z-index:999;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(6,8,10,0.94);color:#f3efe6;font-family:"Segoe UI",system-ui,sans-serif;text-align:center;';
    document.body.appendChild(box);
  }
  const msg = (err && err.message) ? err.message : String(err);
  box.innerHTML = `<div style="max-width:560px">
    <div style="font-size:11px;letter-spacing:.28em;color:#e08a4a;font-weight:700;text-transform:uppercase;margin-bottom:10px">KINGGRAY DRIVE</div>
    <div style="font-size:30px;font-weight:800;line-height:1.1;margin-bottom:12px">Unable to start the game</div>
    <div style="font-size:14px;color:#9aa4ad;line-height:1.6;margin-bottom:14px">KINGGRAY DRIVE needs a browser with WebGL2 enabled (Chrome, Edge, Firefox or Safari). If hardware acceleration is disabled in your browser, enable it and reload.</div>
    <div style="font-family:Consolas,monospace;font-size:11px;color:#6b747c;word-break:break-word">${String(msg).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))}</div>
  </div>`;
}

async function boot() {
  const canvas = document.getElementById('game-canvas');
  if (!canvas) throw new Error('Missing #game-canvas');
  if (!window.WebGL2RenderingContext) throw new Error('WebGL2 is not supported by this browser.');
  const game = new Game(canvas);
  await game.init();
  window.__kgReady = true;
  document.dispatchEvent(new CustomEvent('kinggray-ready'));
}

boot().catch((err) => {
  window.__kgError = String(err && err.stack ? err.stack : err);
  showFatal(err);
});
