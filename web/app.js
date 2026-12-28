import * as worm from './engine.js';
import * as viewer from './viewer.js';
import { mini } from './mini.js';
import { explain } from './dots.js';
const $ = (s) => document.querySelector(s), root = $('#root');
let dark = false;
const say = (el, t) => { if (el.textContent !== t) el.textContent = t; };
const playing = () => { const b = $('[data-do=pause]'), off = worm.isPaused(); b.classList.toggle('off', off); b.setAttribute('aria-label', off ? 'Play' : 'Pause'); };
function mount() {
  worm.mount({ canvas: $('.eye .worm'), stage: $('.eye'), look: dark ? 'glow' : 'photo', fill: 0.86, fillH: 0.86, tilt: -0.6, onStatus(s) { say($('[data-now]'), s.text); say($('[data-speed]'), s.speed.toFixed(2)); const mm = [0.05, 0.1, 0.2, 0.5, 1, 2].find((m) => m * s.pxPerMm >= 60) || 2; $('.bar i').style.width = mm * s.pxPerMm + 'px'; say($('.bar span'), `${mm} mm`); playing(); } });
}
mount(); mini($('[data-do=brain]')); explain($('.versus figure'));
root.addEventListener('click', (e) => {
  const b = e.target.closest('[data-do]'); if (!b) return; const d = b.dataset.do;
  if (d === 'brain') location.hash = 'brain';
  if (d === 'in' || d === 'out') worm.zoomBy(d === 'in' ? 1.4 : 1 / 1.4);
  if (d === 'feed') worm.feed();
  if (d === 'pause') { worm.toggle(); playing(); }
  if (d === 'look') { dark = !dark; worm.setLook(dark ? 'glow' : 'photo'); say(b, dark ? 'Lights on' : 'Lights out'); $('.first').classList.toggle('alt', dark); say($('[data-view-name]'), dark ? 'Simulation view' : 'Simulated microscope view'); }
});
const route = () => (location.hash === '#brain' ? viewer.open(mount) : viewer.close());
addEventListener('hashchange', route); if (location.hash === '#brain') setTimeout(route, 700);
window.worm = worm; window.viewer = viewer;
