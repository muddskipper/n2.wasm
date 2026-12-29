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
// The sketched arrow. Side by side it is a fixed drawing; stacked, it is drawn from the circled words down to "What's fake", wherever the text wraps.
const arrow = $('.arrow'), drawn = [...arrow.children].map((p) => p.getAttribute('d'));
function sketch() {
  const [shaft, head] = arrow.children; if (!matchMedia('(max-width: 759px)').matches) { arrow.setAttribute('viewBox', '0 0 200 150'); shaft.setAttribute('d', drawn[0]); head.setAttribute('d', drawn[1]); return; }
  const o = arrow.getBoundingClientRect(), a = $('.ring').getBoundingClientRect(), r = document.createRange(); r.selectNodeContents($('.truth>div:last-child h2')); const t = r.getBoundingClientRect();
  const x = a.left + a.width / 2 - o.left, y = a.bottom + 9 - o.top, X = t.right + 14 - o.left, Y = t.top + t.height / 2 - o.top, h = Y - y, s = Math.min(o.width - 8, Math.max(x, X) + 62);
  arrow.setAttribute('viewBox', `0 0 ${o.width} ${o.height}`);
  shaft.setAttribute('d', `M${x} ${y}C${x + 4} ${y + h * 0.3} ${s} ${y + h * 0.12} ${s - 6} ${y + h * 0.42}c-4 24-36 24-34 4 2-18 38-16 37 ${h * 0.14}C${s - 4} ${Y - h * 0.08} ${X + 44} ${Y - 2} ${X} ${Y}`);
  head.setAttribute('d', `M${X + 15} ${Y - 12}C${X + 10} ${Y - 6} ${X + 5} ${Y - 2} ${X} ${Y}c7 2 13 6 19 11`);
}
sketch(); new ResizeObserver(sketch).observe($('.truth')); document.fonts?.ready.then(sketch);
const route = () => (location.hash === '#brain' ? viewer.open(mount) : viewer.close());
addEventListener('hashchange', route); if (location.hash === '#brain') setTimeout(route, 700);
window.worm = worm; window.viewer = viewer;
