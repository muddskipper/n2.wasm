import * as worm from './engine.js';
import * as viewer from './viewer.js';
import { mini } from './mini.js';
const $ = (s) => document.querySelector(s), root = $('#root'), GO = ['AVBL', 'AVAL', 'RIML', 'PLML', 'ASEL', 'DB3', 'VB5', 'AIYL'];
let turn = 0, dark = false;
const say = (el, t) => { if (el.textContent !== t) el.textContent = t; };
function mount() {
  worm.mount({ canvas: $('.eye .worm'), stage: $('.eye'), look: dark ? 'glow' : 'photo', fill: 0.86, fillH: 0.86, tilt: -0.6, onStatus(s) { say($('[data-now]'), s.text); say($('[data-speed]'), s.speed.toFixed(2)); $('.bar i').style.width = s.pxPerMm * 0.2 + 'px'; say($('[data-do=pause]'), worm.isPaused() ? 'Play' : 'Pause'); } });
}
mount(); mini($('[data-do=brain]'));
root.addEventListener('click', (e) => {
  const b = e.target.closest('[data-do]'); if (!b) return; const d = b.dataset.do;
  if (d === 'brain') location.hash = 'brain';
  if (d === 'feed') worm.feed();
  if (d === 'go') worm.fireNamed(GO[turn++ % GO.length]);
  if (d === 'pause') { worm.toggle(); say(b, worm.isPaused() ? 'Play' : 'Pause'); }
  if (d === 'glow') { worm.setGlow(!worm.glowOn()); b.setAttribute('aria-checked', worm.glowOn()); }
  if (d === 'look') { dark = !dark; worm.setLook(dark ? 'glow' : 'photo'); say(b, dark ? 'Lights on' : 'Lights out'); $('.first').classList.toggle('alt', dark); say($('[data-view-name]'), dark ? 'Simulation view' : 'Microscope view, simulated'); }
});
const route = () => (location.hash === '#brain' ? viewer.open(mount) : viewer.close());
addEventListener('hashchange', route); if (location.hash === '#brain') setTimeout(route, 700);
window.worm = worm; window.viewer = viewer;
