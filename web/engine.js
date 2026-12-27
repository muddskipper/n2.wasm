// One live worm shared by the page, the button and the viewer. mount() points it at a canvas and a way of drawing it.
import { Sim } from './sim.js';
import { axialSpeed, describeMotion, shouldRun, trackWorm } from './layout.js';
import start0 from './brain.js';
import places from './positions.js';
import { JOB } from './wiring.js';
import { LOOKS, easier, flip, gape, ready, wiggle } from './worm-looks.js';

const brain = { ...start0, ...places };
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), smooth = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
const hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
const centre = (b) => { let x = 0, y = 0; for (let i = 0; i < 24; i++) { x += b[i] / 24; y += b[24 + i] / 24; } return { x, y }; };
export const heading = (b) => Math.atan2(b[24] - b[47], b[0] - b[23]);
export function halfWidth(u) {
  if (u <= 0 || u >= 1) return 0;
  const cap = u < 0.03 ? Math.sqrt(1 - (1 - u / 0.03) ** 2) : 1;
  return 0.04 * cap * (0.52 + 0.48 * smooth((u - 0.03) / 0.3)) * (u > 0.62 ? ((1 - u) / 0.38) ** 1.05 : 1) * (0.8 + 0.2 * Math.sin(Math.PI * u));
}
export function along(b, u) {
  const s = u * 24 - 0.5, i = Math.floor(s), t = s - i;
  const P = (k, c) => k < 0 ? b[c] + k * (b[c + 1] - b[c]) : k > 23 ? b[c + 23] + (k - 23) * (b[c + 23] - b[c + 22]) : b[c + k];
  const at = (c) => { const p = P(i - 1, c), q = P(i, c), r = P(i + 1, c), z = P(i + 2, c); return [0.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - z) * t * t + (3 * q - p - 3 * r + z) * t ** 3), 0.5 * (r - p + 2 * (2 * p - 5 * q + 4 * r - z) * t + 3 * (3 * q - p - 3 * r + z) * t * t)]; };
  const [x, dx] = at(0), [y, dy] = at(24), l = Math.hypot(dx, dy) || 1;
  return { x, y, nx: -dy / l, ny: dx / l };
}

export const names = brain.names, job = (i) => ['sensory neuron', 'interneuron', 'motor neuron'][JOB[i]];
let sim = null, V = null, paused = calm.matches, frameMs = 30, cost = 0, eased = 0, last = 0, pending = 0, onScreen = true;
let frame = { body: Float32Array.from(brain.body), act: Float32Array.from(brain.act), aux: [1, 0, 0, 0], simMs: 0, behaviour: 0 };
const mean = Float32Array.from(brain.act), track = [], fired = [];
const PATCH = 224, food = { on: false, x: 0, y: 0, left: 1, seen: false, crumbs: [], away: 0, uneaten: new Float32Array(PATCH * PATCH).fill(1), mask: new Uint8Array(PATCH * PATCH).fill(255), side: PATCH, rev: 0, bites: 0 }, CRUMBS = 72;
const mouth = { at: null, phase: 0, ms: 0 };
let cam = centre(frame.body), angle = 0, zoom = 1, wish = 1, chosen = false; // zoom eases toward wish
export const ZOOM = [0.3, 4];
/** Zoom in (factor above 1) or out. */
export function zoomBy(k) { wish = Math.min(ZOOM[1], Math.max(ZOOM[0], (food.on && !chosen ? zoom : wish) * k)); chosen = true; }
const motion = { at: null, ms: 0, speed: 0, known: false };

/* ---------- brain recording: 302 rows, 240 columns, 20 seconds ---------- */
const kind = (n) => (/^(DA|VA|DB|VB|DD|VD|AS|VC)\d+$/.exec(n)?.[1] || 'zz');
const MOT = ['DB', 'VB', 'DA', 'VA', 'AS', 'DD', 'VD', 'VC', 'zz'];
export const order = brain.names.map((_, i) => i).sort((a, b) => JOB[a] - JOB[b] || (JOB[a] === '2' ? MOT.indexOf(kind(brain.names[a])) - MOT.indexOf(kind(brain.names[b])) : 0) || brain.u[a] - brain.u[b]);
const tape = document.createElement('canvas'); tape.width = 240; tape.height = 302;
const tx = tape.getContext('2d'), INKS = [[23, 92, 255], [255, 176, 0], [255, 45, 108]], hist = Float32Array.from(brain.act);
let tapeMs = 0;
function column(act) {
  tx.globalCompositeOperation = 'copy'; tx.drawImage(tape, -1, 0); tx.globalCompositeOperation = 'source-over';
  const d = tx.createImageData(1, 302);
  order.forEach((i, row) => {
    hist[i] += (act[i] - hist[i]) * 0.04; const t = Math.min(1, 0.03 + 0.15 * act[i] + Math.max(0, act[i] - hist[i]) * 4.2), c = INKS[JOB[i]];
    d.data.set([...c, Math.round(255 * t)], row * 4);
  });
  tx.putImageData(d, 239, 0);
}

// Three bands: senses, decides, moves. The movers get the most room, because that is where the crawl shows.
const BANDS = [[0, 88, 0, 0.2], [88, 139, 0.2, 0.32], [227, 75, 0.52, 0.48]];
const rowAt = (f) => { const [r, n, y, h] = BANDS.find((b) => f < b[2] + b[3]) || BANDS[2]; return Math.max(0, Math.min(301, r + Math.floor((f - y) / h * n))); };
const yOf = (k) => { const [r, n, y, h] = BANDS.find((b) => k < b[0] + b[1]); return [y + (k - r) / n * h, h / n]; };

export function start() {
  if (sim) return;
  try {
    sim = new Sim(new URL('./worker.js', import.meta.url));
    sim.worker.postMessage({ type: 'init', base: new URL('./', import.meta.url).href, seed: Number(new URLSearchParams(location.search).get('seed')) || 1, search: location.search });
  } catch (e) { sim = { error: String(e), ready: false }; }
}

/** v: { canvas, stage, look, fill, tilt, at:[x,y] (0..1), onStatus, tape } */
export function mount(v) {
  V?.off.abort(); V?.ro.disconnect(); V?.io.disconnect(); const off = new AbortController(), on = (el, t, f) => el.addEventListener(t, f, { signal: off.signal });
  V = { ...v, off, ctx: v.canvas.getContext('2d'), W: 1, H: 1, scale: 1, base: 1, mid: { x: 0, y: 0 }, target: 0, hover: null, spot: [], name: v.look };
  const me = V; setLook(v.look);
  me.ro = new ResizeObserver(size); me.ro.observe(v.canvas); size(); angle = me.target - heading(frame.body);
  me.io = new IntersectionObserver((e) => { if (V === me) onScreen = e[e.length - 1].isIntersecting; }); me.io.observe(v.stage); onScreen = true;
  const spotAt = (e) => { const r = v.canvas.getBoundingClientRect(), k = me.W / r.width; return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k }; };
  // two fingers, or a trackpad pinch (which arrives as ctrl + wheel). A plain wheel still scrolls the page.
  const touches = new Map(); let pinched = 0; const spread = () => { const [a, b] = [...touches.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  on(v.stage, 'pointerdown', (e) => { if (e.pointerType === 'touch') touches.set(e.pointerId, [e.clientX, e.clientY]); });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) on(v.stage, t, (e) => touches.delete(e.pointerId));
  v.stage.addEventListener('touchmove', (e) => { if (e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { signal: off.signal, passive: false });
  v.stage.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomBy(Math.exp(-e.deltaY * 0.01)); } }, { signal: off.signal, passive: false });
  on(v.stage, 'pointermove', (e) => {
    if (e.pointerType === 'mouse') me.hover = me.name === 'photo' ? null : spotAt(e); // no cells to see in the plain view, so none to point at
    if (!touches.has(e.pointerId)) return; const was = touches.size === 2 ? spread() : 0; touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (was) { zoomBy(spread() / Math.max(1, was)); pinched = performance.now(); }
  });
  on(v.stage, 'pointerleave', () => { me.hover = null; });
  on(v.stage, 'click', (e) => {
    if (e.target.closest('button,a,input,label') || performance.now() - pinched < 400) return;
    const p = spotAt(e), i = me.name === 'photo' ? -1 : near(p, e.pointerType === 'mouse' ? 16 : 26);
    if (i >= 0) return fire([i]);
    const dx = (p.x - me.mid.x) / me.scale, dy = (p.y - me.mid.y) / me.scale, [c, s] = [Math.cos(angle), Math.sin(angle)];
    drop(cam.x + dx * c + dy * s, cam.y - dx * s + dy * c);
  });
  if (v.tape) {
    const row = (e) => { const r = v.tape.getBoundingClientRect(); return order[rowAt((e.clientY - r.top) / r.height)]; };
    on(v.tape, 'pointermove', (e) => { me.row = row(e); }); on(v.tape, 'pointerleave', () => { me.row = -1; }); on(v.tape, 'click', (e) => fire([row(e)]));
  }
  start(); requestAnimationFrame(() => V === me && draw());
}
export function setLook(name) { V.hover = null; V.name = LOOKS[name] && ready(LOOKS[name]) ? name : 'pencil'; frameMs = 30; cost = 0; eased = performance.now(); }
export const lightsOut = () => LOOKS.alive.dark;
export { flip };
let marked = -1;
/** Shows or hides the lit-up neurons on the realistic worm. */
export const isPaused = () => paused;
export function toggle(p = !paused) { paused = p; }
export function fire(list) { start(); if (paused) toggle(false); for (const i of list) { sim.send?.({ type: 'stimulate', index: i }); fired.push({ i, t: performance.now(), tag: list.length < 3 && V.W > 400 }); } }
export const fireNamed = (...n) => fire(n.map((x) => names.indexOf(x)));
export function feed() { const h = heading(frame.body) + (Math.random() - 0.5) * 1.2, b = frame.body; drop(b[0] + 0.38 * Math.cos(h), b[24] + 0.38 * Math.sin(h)); }
function drop(x, y) {
  chosen = false; Object.assign(food, { x, y, on: true, left: 1, seen: false, served: false, away: 0, bites: 0, rev: food.rev + 1, crumbs: Array.from({ length: CRUMBS }, (_, k) => { const r = 0.21 * Math.sqrt((k + 0.5) / CRUMBS), a = k * 2.39996; return { k, x: x + r * Math.cos(a) + 0.02 * (hash(k, 1) - 0.5), y: y + r * Math.sin(a) + 0.02 * (hash(k, 2) - 0.5) }; }) });
  food.uneaten.fill(1); food.mask.fill(255);
  start(); sim.send?.({ type: 'food', x, y, on: true }); if (paused) toggle(false);
}
const REACH = 0.029, APPETITE = 2.7; // how far around the mouth a bite reaches (body lengths), and how much it takes
/** One soft bite: food thins most at the mouth and fades out around it, so repeated bites build a feathered path. */
function bite(x, y, amount) {
  const n = PATCH, cx = (x - food.x + 0.5) * n, cy = (y - food.y + 0.5) * n, r = REACH * n, far = Math.ceil(r * 2.7); let took = 0;
  for (let j = Math.max(0, Math.floor(cy - far)); j <= Math.min(n - 1, cy + far); j++) for (let i = Math.max(0, Math.floor(cx - far)); i <= Math.min(n - 1, cx + far); i++) {
    const g = Math.exp(-((i + 0.5 - cx) ** 2 + (j + 0.5 - cy) ** 2) / (r * r)); if (g < 0.001) continue;
    const k = j * n + i, was = food.uneaten[k]; food.uneaten[k] = was * Math.exp(-amount * g); took += was - food.uneaten[k]; food.mask[k] = Math.round(255 * food.uneaten[k]);
  }
  if (took > 0.01) { food.rev++; food.bites++; }
}
const uneatenAt = (x, y) => { const i = Math.floor((x - food.x + 0.5) * PATCH), j = Math.floor((y - food.y + 0.5) * PATCH); return i < 0 || j < 0 || i >= PATCH || j >= PATCH ? 1 : food.uneaten[j * PATCH + i]; };
/** Food only goes where the mouth is, and only while it is open. */
function eat(dt) {
  const p = along(frame.body, 0.004), sway = wiggle(0.004, frame.simMs / 1000), tip = { x: p.x + p.nx * sway, y: p.y + p.ny * sway }, was = mouth.at || tip, from = mouth.phase, turn = (frame.aux[2] - from + 1) % 1, fresh = frame.simMs - mouth.ms < 400;
  mouth.at = tip; mouth.phase = frame.aux[2]; mouth.ms = frame.simMs; if (!food.on) return;
  const off = Math.hypot(tip.x - food.x, tip.y - food.y);
  if (fresh && turn > 0 && off < 0.5) {
    const n = Math.ceil(turn / 0.08);
    for (let k = 0; k < n; k++) { const t = (k + 0.5) / n, open = gape(from + turn * t); if (open > 0.12) bite(was.x + (tip.x - was.x) * t, was.y + (tip.y - was.y) * t, APPETITE * open * turn / n); }
    food.crumbs = food.crumbs.filter((c) => uneatenAt(c.x, c.y) > 0.45);
  }
  if (off < 0.42) { food.seen = true; food.away = 0; } else if (food.seen) food.away += dt;
  if (!food.served) { food.served = frame.aux[0] > 0.9; return; } // the simulation hasn't noticed the new food yet
  food.left = Math.min(smooth(frame.aux[0] / 0.12), 1 - smooth((food.away - 25) / 4)); // it thins out once it is all eaten, or long after the worm has left
  if (food.left <= 0.004) { food.on = false; sim.send?.({ type: 'food', x: food.x, y: food.y, on: false }); }
}
function near(p, reach) { let k = -1, best = reach; V.spot.forEach(([x, y], i) => { const d = Math.hypot(x - p.x, y - p.y); if (d < best) { best = d; k = i; } }); return k; }

function size() {
  const c = V.canvas, d = V.d = Math.min(devicePixelRatio || 1, 1.5), W = V.W = c.clientWidth || 1, H = V.H = c.clientHeight || 1;
  c.width = Math.round(W * d); c.height = Math.round(H * d); V.ctx.setTransform(d, 0, 0, d, 0, 0);
  const tall = W < 700 && H > W * 0.8, f = V.fill || 0.66;
  V.base = tall ? Math.min(W * 1.0, H * 0.8) : Math.min(W * f, H * (V.fillH || 1.7)); V.scale = V.base * zoom;
  V.target = tall ? -0.95 : V.tilt ?? -0.1; const at = (tall && V.atPhone) || V.at || [0.5, 0.5]; V.mid = { x: W * at[0], y: H * at[1] };
}
/** Eases toward the visitor's zoom. New food makes the view step back until both fit, unless they have zoomed since. */
function refocus(dt) {
  const c = centre(frame.body), fits = food.on && !chosen ? Math.max(0.62, Math.min(V.W, V.H) / 2 / V.base / (Math.hypot(food.x - c.x, food.y - c.y) + 0.22)) : Infinity, to = Math.min(wish, fits);
  zoom += (to - zoom) * (1 - Math.exp(-dt * (to === wish ? 7 : 1.8))); if (Math.abs(to - zoom) < 0.001) zoom = to; V.scale = V.base * zoom;
}
function draw() {
  const { ctx, W, H, mid, scale } = V, look = LOOKS[V.name], spin = [Math.cos(angle), Math.sin(angle)];
  const toScreen = (x, y) => { const dx = (x - cam.x) * scale, dy = (y - cam.y) * scale; return [mid.x + dx * spin[0] - dy * spin[1], mid.y + dx * spin[1] + dy * spin[0]]; };
  ctx.clearRect(0, 0, W, H);
  V.spot = look.draw({ calm: calm.matches, running: !paused && !!sim?.latest, ctx, W, H, d: V.d, scale, spin, angle, cam, mid, frame, food, track, toScreen, along, halfWidth, brain, mean });
  const ink = look.ink, now = performance.now(), font = getComputedStyle(V.canvas).fontFamily;
  const tag = (text, x, y) => { ctx.font = `600 15px ${font}`; const w = ctx.measureText(text).width + 20; x = Math.max(6, Math.min(W - w - 6, x)); y = Math.max(6, y); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.roundRect(x, y, w, 28, 5); ctx.fill(); ctx.fillStyle = '#10191c'; ctx.fillText(text, x + 10, y + 19); };
  for (let k = fired.length - 1; k >= 0; k--) { const q = fired[k], t = (now - q.t) / 1600; if (t > 1) { fired.splice(k, 1); continue; } const [x, y] = V.spot[q.i]; ctx.globalAlpha = 1 - t; ctx.strokeStyle = ink; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(x, y, 8 + 46 * (1 - (1 - t) ** 3), 0, 7); ctx.stroke(); ctx.globalAlpha = 1; if (q.tag) tag(`${names[q.i]} fired`, x - 40, y - 56); }
  if (marked >= 0) { const [x, y] = V.spot[marked]; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, 8, 0, 7); ctx.stroke(); }
  if (!fired.length) { const i = V.row >= 0 && V.row !== undefined ? V.row : V.hover ? near(V.hover, 16) : -1; if (i >= 0) { const [x, y] = V.spot[i]; ctx.strokeStyle = ink; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 9, 0, 7); ctx.stroke(); tag(`${names[i]}, ${job(i)}`, x - 40, y - 46); } V.canvas.style.cursor = i >= 0 ? 'pointer' : 'crosshair'; }
  if (V.tape) { const t = V.tape, c = t.getContext('2d'); if (t.width !== 960) { t.width = 960; t.height = 604; } c.imageSmoothingEnabled = false; c.clearRect(0, 0, 960, 604); for (const [a, n, y, h] of BANDS) c.drawImage(tape, 0, a, 240, n, 0, y * 604, 960, h * 604); if (V.row >= 0) { const [y, h] = yOf(order.indexOf(V.row)); c.fillStyle = '#0c1030'; c.fillRect(0, y * 604 - 2, 960, 2); c.fillRect(0, (y + h) * 604, 960, 2); } }
}
function advance(dt) {
  const c = centre(frame.body); cam = trackWorm(cam, c, dt);
  angle += wrap(V.target - heading(frame.body) - angle) * (1 - Math.exp(-dt / 2.5));
  for (let i = 0; i < 302; i++) mean[i] += (frame.act[i] - mean[i]) * (1 - Math.exp(-dt / 2));
  const t = track[track.length - 1], p = along(frame.body, 0.96);
  if (!t || Math.hypot(p.x - t[0], p.y - t[1]) > 0.025) { track.push([p.x, p.y]); if (track.length > 130) track.shift(); }
  if (frame.simMs - tapeMs > 1000 / 12) { tapeMs = frame.simMs; column(frame.act); }
  eat(dt);
  if (!motion.at) Object.assign(motion, { at: c, ms: frame.simMs });
  const secs = (frame.simMs - motion.ms) / 1000;
  if (secs >= 0.5) { const s = axialSpeed(motion.at, c, { x: frame.body[0], y: frame.body[24] }, secs); motion.speed = motion.known ? (motion.speed + s) / 2 : s; motion.known = true; Object.assign(motion, { at: c, ms: frame.simMs }); }
}
let told = 0, seen = false;
function loop(now) {
  requestAnimationFrame(loop); const gap = now - last; if (!V || gap < frameMs) return; last = now;
  if (shouldRun({ userPaused: paused, tabHidden: document.hidden, onScreen })) {
    pending = Math.min(pending + gap, 250); if (sim.ready && sim.tick(pending, 1)) pending = 0;
    if (sim.latest) { frame = sim.latest; if (!seen) { seen = true; mean.set(frame.act); cam = centre(frame.body); angle = V.target - heading(frame.body); track.length = 0; } advance(Math.min(gap, 250) / 1000); }
  } else pending = 0;
  if (!onScreen || document.hidden) return;
  refocus(Math.min(gap, 250) / 1000);
  const t0 = performance.now(); draw(); cost += (performance.now() - t0 - cost) * 0.1;
  if (cost > 9 && now - eased > 1500) { eased = now; cost = 6; if (!easier()) frameMs = Math.min(66, frameMs + 12); }
  if (now - told > 300) { told = now; V.onStatus?.({ text: sim.error ? 'The worm couldn\'t start in this browser' : paused ? 'Paused' : seen ? describeMotion(motion.speed, frame.aux[1] > 0.5, frame.behaviour) : 'Waking up', speed: Math.abs(motion.speed), eating: food.on, pxPerMm: V.scale }); }
}
requestAnimationFrame(loop);
/** Where each neuron is on the visitor's screen right now. */
export function spots() { const r = V.canvas.getBoundingClientRect(), k = r.width / V.W; return V.spot.map(([x, y]) => [r.left + x * k, r.top + y * k]); }
export function spotsNow() { V.canvas.isConnected && draw(); return spots(); }
export const live = () => frame;
export const jump = (i) => Math.min(1, Math.max(0, (frame.act[i] - mean[i]) * 2.2));
/** Marks one neuron on the worm (the one picked in the viewer), or none with -1. */
export function mark(i) { marked = i; }
export const silenced = new Set();
export function silence(i, on) { on ? silenced.add(i) : silenced.delete(i); sim.send?.({ type: 'ablate', index: i, on }); }
export const debug = { food, get cost() { return [cost, frameMs]; }, get camera() { return { x: cam.x, y: cam.y, zoom, scale: V.scale, worm: centre(frame.body) }; }, get frame() { return frame; }, get sim() { return sim; } };
