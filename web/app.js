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
// The sketched arrow from "procedural animation" to the simple worm. Text wraps differently at every width, so measure it.
function sketch() {
  const box = $('main .w').getBoundingClientRect(), a = $('#from').getBoundingClientRect(), g = document.createRange(); g.selectNodeContents($('#to'));
  const line = g.getClientRects()[0], x = a.right - box.left + 16, y = a.top + a.height / 2 - box.top, side = box.width >= 900, [shaft, head] = $('.link').children;
  if (side) { // out to the right, one loop, then back in to the end of the paragraph's first line
    const X = line.right - box.left + 16, Y = line.top + line.height / 2 - box.top, h = Y - y, o = Math.max(x, X) + 88;
    shaft.setAttribute('d', `M${x} ${y}C${x + 60} ${y - 14} ${o + 6} ${y + h * 0.1} ${o} ${y + h * 0.4}c-5 34-50 34-48 6 3-26 54-22 52 ${h * 0.2}C${o + 2} ${Y - h * 0.12} ${X + 60} ${Y - 2} ${X} ${Y}`); head.setAttribute('d', `M${X + 19} ${Y - 14}C${X + 12} ${Y - 7} ${X + 6} ${Y - 3} ${X} ${Y}c8 3 16 7 24 14`);
  } else { // no room beside it: down past the end of the heading, onto the paragraph
    g.selectNodeContents($('.versus h2')); const X = Math.min(box.width - 14, Math.max(g.getBoundingClientRect().right - box.left + 26, line.right - box.left - 6)), Y = line.top - box.top - 3, h = Y - y;
    shaft.setAttribute('d', x > X ? `M${x} ${y}C${x + 80} ${y - 10} ${X + 14} ${y + h * 0.35} ${X} ${Y}` : `M${x} ${y}C${x + (X - x) * 0.6} ${y - 6} ${X + 6} ${y + h * 0.25} ${X} ${Y}`); head.setAttribute('d', `M${X - 10} ${Y - 15}C${X - 6} ${Y - 9} ${X - 3} ${Y - 4} ${X} ${Y}c3-6 7-11 12-15`);
  }
}
sketch(); new ResizeObserver(sketch).observe($('main .w')); document.fonts?.ready.then(sketch);
const route = () => (location.hash === '#brain' ? viewer.open(mount) : viewer.close());
addEventListener('hashchange', route); if (location.hash === '#brain') setTimeout(route, 700);
window.worm = worm; window.viewer = viewer;
