import { Sim } from './sim.js';
import { Renderer } from './render/gl.js';
import { ConnectomeMap, PATHWAYS } from './map.js';
import { Rig } from './rig.js';
import { Drawer } from './drawer.js';
import { FrameStats } from './metrics.js';
import { axialSpeed, clampZoom, describeMotion, followCamera, niceScaleBar, screenToWorld, shouldRun } from './layout.js';
import { Recorder, ROWS } from './recorder.js';

const $ = (id) => document.getElementById(id);
const canvas = $('view');
const hud = $('hud');
const params = new URLSearchParams(location.search);
const sim = new Sim('worker.js');
window.celegan = { sim, food: null }; // handle for tests and the console
sim.start(Number(params.get('seed')) || 1);

let renderer = null;
try {
  renderer = new Renderer(canvas);
} catch (e) {
  $('state').textContent = 'This browser cannot draw the plate';
  $('stateDetail').textContent = `It needs WebGL 2. The neural recording still works. (${e.message})`;
}

let cam = { x: 0, y: 0 };
let camInit = false;
let timescale = 1; // real time
let pendingMs = 0;
let lastT = performance.now();
const wallStart = performance.now();
const food = { x: 0, y: 0, on: false, left: 1, seen: false };
window.celegan.food = food;
const stats = new FrameStats(240);
const ablated = new Set();
let lastFrameMs = 16;
let busyAcc = 0, busyWall = 0, busy = 0;
let rate = 1, rateSim = 0, rateWall = wallStart;

// ---------- play / pause ----------
// Reduced motion: nothing moves until the visitor presses Play.
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let userPaused = calm.matches;
let onScreen = true; // false when the page is embedded and scrolled out of view
let drawnKey = '';
let animMs = 0; // clock for purely visual motion; stands still while paused
const showPlay = () => {
  $('playBtn').textContent = userPaused ? 'Play' : 'Pause';
  $('playBtn').setAttribute('aria-pressed', String(userPaused));
};
$('playBtn').onclick = () => { userPaused = !userPaused; showPlay(); };
calm.addEventListener('change', (e) => { if (e.matches) { userPaused = true; showPlay(); } });
new IntersectionObserver((es) => { onScreen = es[es.length - 1].isIntersecting; }).observe(canvas);
showPlay();

// ---------- microscope canvas ----------
new ResizeObserver(() => renderer?.resize(canvas.clientWidth, canvas.clientHeight, devicePixelRatio)).observe(canvas);
canvas.addEventListener('click', (e) => {
  if (!renderer) return;
  const r = canvas.getBoundingClientRect();
  const k = renderer.w / r.width;
  // in stereo the plate appears twice; either half maps to the same world point
  const px = ((((e.clientX - r.left) * k - renderer.pairX) % renderer.fw) + renderer.fw) % renderer.fw;
  const p = screenToWorld(px, (e.clientY - r.top) * k, cam, renderer.viewScale, renderer.fw, renderer.h);
  dropFood(p.x, p.y);
});
function dropFood(x, y) {
  Object.assign(food, { x, y, on: true, left: 1, seen: false });
  sim.send({ type: 'food', x, y, on: true });
  $('plateHint').hidden = true;
}

// ---------- debug drawer ----------
const drawer = new Drawer($('drawer'), sim);
const toggleStats = () => {
  hud.hidden = !drawer.toggle();
  $('statsBtn').textContent = drawer.visible ? 'Hide statistics' : 'Show statistics and tuning';
};
$('statsBtn').onclick = toggleStats;
addEventListener('keydown', (e) => {
  if ((e.key === 'd' || e.key === 'D') && !e.ctrlKey && !e.metaKey && !e.altKey && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) toggleStats();
});
if (params.get('debug') === '1') toggleStats();

// ---------- zoom, stereo, scale bars ----------
const BL_MM = 1.0; // the simulated adult is about 1 mm long
let zoom = clampZoom(Number(params.get('zoom')) || 1);
const setZoom = (z) => { zoom = clampZoom(z); renderer?.setZoom(zoom); $('zoomReset').textContent = `${+zoom.toFixed(2)}x`; };
canvas.addEventListener('wheel', (e) => { e.preventDefault(); setZoom(zoom * (e.deltaY > 0 ? 0.9 : 1.1)); }, { passive: false });
$('zoomIn').onclick = () => setZoom(zoom * 1.25);
$('zoomOut').onclick = () => setZoom(zoom / 1.25);
$('zoomReset').onclick = () => setZoom(1);
$('stereo').onchange = (e) => {
  renderer?.setStereo(e.target.checked);
  $('sb1').hidden = !e.target.checked;
  updateScaleBars();
};
function updateScaleBars() {
  if (!renderer) return;
  const pxPerMm = (renderer.viewScale / renderer.dpr) / BL_MM; // CSS px per mm
  const bar = niceScaleBar(pxPerMm, 110);
  const eyeW = renderer.fw / renderer.dpr;
  const pairX = renderer.pairX / renderer.dpr;
  [['sb0', renderer.stereo ? pairX + 14 : drawer.visible ? 362 : 14], ['sb1', pairX + eyeW + 14]].forEach(([id, left]) => {
    const el = $(id);
    el.style.left = `${left}px`;
    el.querySelector('i').style.width = `${bar.px}px`;
    el.querySelector('b').textContent = bar.label;
  });
}
new ResizeObserver(() => { updateScaleBars(); }).observe(canvas);
setZoom(zoom);
if (params.has('stereo')) { $('stereo').checked = true; $('stereo').onchange({ target: $('stereo') }); }

// ---------- temperature field (thermotaxis) ----------
const GRAD = 1.0; // degC per body length, warmer toward +x
const T0 = 20; // degC at the world origin
let thermal = null; // {t0, gx, gy, tc} while the field is on
const applyThermal = () => {
  const tc = Number($('tc').value);
  $('tcOut').textContent = `${tc.toFixed(1)} °C`;
  thermal = $('thermal').checked ? { t0: T0, gx: GRAD, gy: 0, tc } : null;
  renderer?.setThermal(thermal);
  sim.send({ type: 'thermal', on: !!thermal, t0: T0, gx: GRAD, gy: 0, tc });
  $('tcRow').hidden = !thermal;
  $('tempRead').hidden = !thermal;
  if (!thermal) $('iso').replaceChildren();
};
$('thermal').onchange = applyThermal;
$('tc').oninput = applyThermal;
let musTop = 0.1; // running scale for the muscle-cell brightness
const muscles = new Float32Array(48); // 0..1 contraction, [2k] dorsal, [2k+1] ventral (shared by both views)
if (renderer) renderer.muscles = muscles;
if (params.get('muscles')) $('musChk').checked = true;
let pendingThermal = params.has('thermal'); // applied once the worker is up
if (pendingThermal) { $('thermal').checked = true; if (params.get('thermal')) $('tc').value = params.get('thermal'); }
const isoPool = new Map();
/** Isotherm labels along the top of the view; the gradient is along x, so each isotherm is a vertical line. */
function updateIso(cam) {
  if (!thermal || !renderer || renderer.stereo) { if (isoPool.size) { $('iso').replaceChildren(); isoPool.clear(); } return; }
  const k = renderer.viewScale / renderer.dpr; // CSS px per body length
  const mid = renderer.fw / renderer.dpr / 2;
  const left = drawer.visible ? 360 : 10;
  const right = canvas.clientWidth - 70;
  const wanted = new Set();
  for (let T = Math.ceil(thermal.t0 + thermal.gx * (cam.x - mid / k)); T <= thermal.t0 + thermal.gx * (cam.x + mid / k); T++) {
    const x = mid + (((T - thermal.t0) / thermal.gx) - cam.x) * k;
    if (x < left || x > right) continue;
    wanted.add(T);
    let el = isoPool.get(T);
    if (!el) { el = document.createElement('span'); el.textContent = `${T}°`; $('iso').append(el); isoPool.set(T, el); }
    el.className = Math.abs(T - thermal.tc) < 0.5 ? 'tc' : '';
    el.style.left = `${x}px`;
  }
  for (const [T, el] of isoPool) if (!wanted.has(T)) { el.remove(); isoPool.delete(T); }
}

// ---------- controls ----------
$('clearFood').onclick = () => { food.on = false; sim.send({ type: 'food', x: 0, y: 0, on: false }); };
$('dropFood').onclick = () => {
  const b = sim.latest?.body;
  if (!b) return;
  const a = Math.random() * 2 * Math.PI;
  dropFood(b[0] + 1.2 * Math.cos(a), b[24] + 1.2 * Math.sin(a));
};
$('noise').onchange = (e) => sim.send({ type: 'noise', on: e.target.checked });
const speed = $('speed');
const setSpeed = () => { timescale = 0.25 * 240 ** Number(speed.value); $('speedOut').textContent = `${timescale.toFixed(timescale < 2 ? 2 : 1)}x`; };
speed.oninput = setSpeed;
setSpeed();
if (params.has('speed')) { timescale = Number(params.get('speed')); $('speedOut').textContent = `${timescale}x`; speed.value = String(Math.log(timescale / 0.25) / Math.log(240)); }

// ---------- connectome map + simple muscle view ----------
let map = null;
let rig = null;
let recorder = null;
const mapHidden = () => document.body.classList.contains('map-hidden');
addEventListener('keydown', (e) => {
  // C opens or closes the wiring map (not while typing)
  if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey && !e.altKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) toggleMap();
});
/** While the map is open, the cheap muscle rig is drawn behind it instead of the microscope view. */
const mapInUse = () => !mapHidden() && $('liteChk').checked;
const rigCanvas = $('rig');
let renderScale = 1, slowFrames = 0, fastFrames = 0, frameMsEma = 16, frameNo = 0, mapDt = 0, lastDrawerT = 0;
const mapCanvas = $('map');
fetch('meta.json').then((r) => r.json()).then((meta) => {
  map = new ConnectomeMap(mapCanvas, meta);
  window.celegan.map = map;
  recorder = new Recorder($('recAct'), $('recBend'), meta.names);
  $('rows').replaceChildren(...ROWS.map((r, i) => {
    const b = document.createElement('button');
    b.innerHTML = `<b>${r.id}</b><span>${r.does}</span>`;
    b.title = `Stimulate ${r.id}`;
    b.setAttribute('aria-label', `Stimulate ${r.id} (${r.does})`);
    b.onclick = () => {
      recorder.members[i].forEach((m) => sim.send({ type: 'stimulate', index: m }));
      b.classList.add('fired');
      setTimeout(() => b.classList.remove('fired'), 400);
    };
    return b;
  }));
  rig = new Rig(rigCanvas, meta);
  new ResizeObserver(() => rig.resize(rigCanvas.clientWidth, rigCanvas.clientHeight, devicePixelRatio)).observe(rigCanvas);
  rig.resize(rigCanvas.clientWidth, rigCanvas.clientHeight, devicePixelRatio);
  const fit = () => map.resize(mapCanvas.clientWidth, mapCanvas.clientHeight, devicePixelRatio);
  new ResizeObserver(fit).observe(mapCanvas);
  fit();
  const opt = (id, key) => { $(id).onchange = (e) => (map.opts[key] = e.target.checked); };
  $('layoutBtn').onclick = () => {
    const graph = map.opts.layout !== 'graph';
    map.setLayout(graph ? 'graph' : 'wiring');
    $('layoutBtn').textContent = graph ? 'wiring view' : 'graph view';
    $('forceBox').hidden = !graph;
    $('mapInfo').textContent = graph ? 'drag to rotate the cloud · drag a neuron to pull it · wheel to zoom · click to focus' : 'drag to pan · wheel to zoom · click a neuron to focus';
  };
  if (params.get('layout') === 'graph') $('layoutBtn').onclick();
  opt('oReact', 'reactive');
  fetch('reactions.json').then((r) => r.json()).then((o) => map.setReactions(o)).catch(() => {});
  opt('oLabels', 'labels'); opt('oChem', 'chem'); opt('oGap', 'gap'); opt('oExc', 'exc'); opt('oInh', 'inh'); opt('oMag', 'magnifier');
  for (const [id, key] of [['fCenter', 'center'], ['fRepel', 'repel'], ['fLink', 'link'], ['fDist', 'dist']]) $(id).oninput = (e) => map.setForce(key, Number(e.target.value));
  $('oBloom').oninput = (e) => (map.opts.bloom = Number(e.target.value));
  const simp = $('simp');
  // slider steps -> merge radius (in map units); node count falls from 302 to about 10
  const RADII = [0, 0.004, 0.008, 0.012, 0.016, 0.02, 0.03, 0.04, 0.055, 0.075, 0.1, 0.14, 0.2, 0.3];
  const applySimp = () => {
    map.setByClass($('oClass').checked);
    map.setSimplify(RADII[Number(simp.value)] ?? 0);
    const n = map.level.nodes.length;
    $('simpLabel').textContent = `${n} nodes`;
  };
  simp.oninput = applySimp;
  $('oClass').onchange = applySimp;
  if (params.get('mode') === 'merged') $('oClass').checked = true;
  applySimp();
  if (PATHWAYS[params.get('focus')]) { map.setFocus(params.get('focus')); $('focus').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.focus === params.get('focus'))); }
  let down = null;
  const silenceSet = (members, off) => {
    members.forEach((m) => {
      off ? ablated.add(m) : ablated.delete(m);
      sim.send({ type: 'ablate', index: m, on: off });
    });
    $('restoreAllBtn').hidden = !ablated.size;
    $('ablated').textContent = ablated.size ? `silenced: ${[...ablated].map((i) => map.meta.names[i]).join(', ')}` : '';
  };
  const focusedMembers = () => {
    const lvl = map.level;
    return map.focusMember >= 0 ? lvl.nodes[lvl.nodeOf[map.focusMember]].members : [];
  };
  const refreshFocusUi = () => {
    const mem = focusedMembers();
    $('silenceBtn').hidden = !mem.length;
    $('stimBtn').hidden = !mem.length;
    if (mem.length) {
      const lab = mem.length === 1 ? map.meta.names[mem[0]] : `${map.meta.class[mem[0]]} (${mem.length})`;
      const off = mem.every((m) => ablated.has(m));
      $('silenceBtn').textContent = `${off ? 'restore' : 'silence'} ${lab}`;
      const rx = map.reactionOf(mem);
      $('stimBtn').textContent = rx ? `fire ${lab} (${rx.verb})` : `fire ${lab}`;
    }
  };
  $('restoreAllBtn').onclick = () => { silenceSet([...ablated], false); refreshFocusUi(); };
  $('stimBtn').onclick = () => {
    const mem = focusedMembers();
    map.fire(mem);
    mem.forEach((m) => sim.send({ type: 'stimulate', index: m }));
  };
  addEventListener('keydown', (e) => { if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey && !e.altKey && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName) && map.focusMember >= 0) $('stimBtn').click(); });
  $('silenceBtn').onclick = () => {
    const mem = focusedMembers();
    silenceSet(mem, !mem.every((m) => ablated.has(m)));
    refreshFocusUi();
  };
  mapCanvas.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
  mapCanvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
    const r = mapCanvas.getBoundingClientRect();
    // click a neuron: the camera focuses on it; click anywhere else: back to the whole worm
    if (!map.focusAt(e.clientX - r.left, e.clientY - r.top)) map.clearFocus();
    refreshFocusUi();
  });
  // double-click anywhere on the map resets the camera completely (silencing is the button under the map once a neuron is focused)
  mapCanvas.addEventListener('dblclick', () => { map.resetView(); refreshFocusUi(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && map.focusMember >= 0) { map.clearFocus(); refreshFocusUi(); } });
  mapCanvas.addEventListener('pointermove', (e) => {
    const r = mapCanvas.getBoundingClientRect();
    const lab = map.labelAt(e.clientX - r.left, e.clientY - r.top);
    const rxt = lab && map.reactionAt(e.clientX - r.left, e.clientY - r.top);
    $('mapInfo').textContent = lab ? `${lab}${rxt ? ` · ${rxt}` : ''} · click to focus · double-click resets the view` : map.opts.layout === 'graph' ? 'drag to rotate the cloud · drag a neuron to pull it · wheel to zoom · click to focus' : 'drag to pan · wheel to zoom · click a neuron to focus';
  });
});
$('filterBtn').onclick = () => { $('filterMenu').hidden = !$('filterMenu').hidden; };
function toggleMap(open = mapHidden()) {
  document.body.classList.toggle('map-hidden', !open);
  $('stage').inert = $('side').inert = open; // keyboard focus stays in the map while it covers the page
  (open ? $('fsClose') : $('fsBtn')).focus({ preventScroll: true });
}
$('fsBtn').onclick = () => toggleMap(true);
$('fsClose').onclick = () => toggleMap(false);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !mapHidden()) toggleMap(false); });
$('focus').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !map) return;
  map.setFocus(b.dataset.focus || null);
  $('focus').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
});

// ---------- frame loop ----------
const motion = { at: null, simMs: 0, speed: 0, known: false, shownAt: 0 };
/** Plain-words status: what the worm is doing and how fast, from the body itself (0.5 s of simulated time). */
function updateState(f) {
  const cur = { x: 0, y: 0 };
  for (let i = 0; i < 24; i++) { cur.x += f.body[i] / 24; cur.y += f.body[24 + i] / 24; }
  if (!motion.at || f.simMs < motion.simMs) Object.assign(motion, { at: cur, simMs: f.simMs });
  const secs = (f.simMs - motion.simMs) / 1000;
  if (secs >= 0.5) {
    const now = axialSpeed(motion.at, cur, { x: f.body[0], y: f.body[24] }, secs);
    motion.speed = motion.known ? motion.speed + 0.5 * (now - motion.speed) : now;
    motion.known = true;
    Object.assign(motion, { at: cur, simMs: f.simMs });
  }
  if (sim.error) { $('state').textContent = 'The simulation stopped'; $('stateDetail').textContent = 'Reload the page to start again.'; return; }
  const t = performance.now();
  if (!renderer || t - motion.shownAt < 250 || (!motion.known && !userPaused)) return; // no speed measured yet: keep "Starting…"
  motion.shownAt = t;
  $('state').textContent = userPaused ? (f.simMs < 1 ? 'Ready. Press Play.' : 'Paused') : describeMotion(motion.speed, f.aux[1] > 0.5, f.behaviour);
  const bits = [`${Math.abs(motion.speed).toFixed(2)} body lengths per second`];
  if (food.on) bits.push(`food ${Math.hypot(f.body[0] - food.x, f.body[24] - food.y).toFixed(1)} away`);
  $('stateDetail').textContent = bits.join(', ');
  $('clearFood').hidden = !food.on;
}

function loop(now) {
  const gap = now - lastT;
  lastT = now;
  lastFrameMs = gap;
  stats.push(gap);
  // wall time the worker could not use yet carries over, capped so a background tab never bursts
  const running = shouldRun({ userPaused, tabHidden: document.hidden, onScreen });
  if (running) animMs += Math.min(gap, 100);
  pendingMs = running ? Math.min(pendingMs + gap, 250) : 0;
  if (running && sim.tick(pendingMs, timescale)) pendingMs = 0;
  if (pendingThermal && sim.ready) { pendingThermal = false; applyThermal(); }
  frameNo++;
  frameMsEma += 0.05 * (Math.min(gap, 200) - frameMsEma);
  const inUse = !!rig && !!renderer && mapInUse();
  document.body.classList.toggle('lite', inUse);
  // dynamic resolution: if the realistic render is over budget, draw it smaller (stretched by CSS), and grow back when there is headroom
  if (renderer && !inUse && !params.has('fullres')) {
    if (frameMsEma > 26) { slowFrames++; fastFrames = 0; } else if (frameMsEma < 18) { fastFrames++; slowFrames = 0; } else slowFrames = fastFrames = 0;
    if (slowFrames > 45 && renderScale > 0.5) { renderScale = Math.max(0.5, renderScale * 0.85); renderer.setRenderScale(renderScale); slowFrames = 0; }
    if (fastFrames > 240 && renderScale < 1) { renderScale = Math.min(1, renderScale * 1.1); renderer.setRenderScale(renderScale); fastFrames = 0; }
  }
  const f = sim.latest;
  if (f) {
    if (renderer) {
      let cx = 0, cy = 0;
      for (let i = 0; i < 24; i++) { cx += f.body[i]; cy += f.body[24 + i]; }
      // deep zoom drifts the view from the body centre toward the head
      const wHead = Math.min(1, Math.max(0, (zoom - 1.5) / 3));
      const centre = { x: (cx / 24) * (1 - wHead) + f.body[0] * wHead, y: (cy / 24) * (1 - wHead) + f.body[24] * wHead };
      if (!camInit) { cam = centre; camInit = true; }
      cam = followCamera(cam, centre, Math.min(gap, 100) / 1000, 4);
      updateScaleBars();
      updateIso(cam);
      // feeding state from the sim: lawn greys out as it is eaten; muscle cells; pharyngeal pumping
      food.left = f.aux[0];
      if (params.has('foodleft')) { // debug: pin a lawn in view at a fixed eaten fraction
        Object.assign(food, { x: 0.5, y: 0.25, on: true, left: Number(params.get('foodleft')), seen: false });
      } else if (food.on) {
        if (food.left > 0) food.seen = true;
        else if (food.seen) food.on = false; // eaten up
      }
      renderer.pump = f.aux[2];
      renderer.eating = f.aux[1];
      renderer.showMuscles = $('musChk').checked;
      if (renderer.showMuscles || inUse) {
        const m = f.muscle;
        let top = 0.02;
        for (let k = 0; k < 24; k++) {
          const d = Math.max(0, m[2 * k] - m[2 * k + 1]), v = Math.max(0, m[2 * k + 1] - m[2 * k]);
          muscles[2 * k] = d;
          muscles[2 * k + 1] = v;
          top = Math.max(top, d, v);
        }
        musTop += 0.05 * (top - musTop);
        for (let i = 0; i < 48; i++) muscles[i] = Math.min(1, muscles[i] / musTop);
      }
      if (!inUse) {
        // Paused or scrolled away: the picture is standing still, so draw it again only when something in it changed.
        const key = running ? '' : [f.simMs, cam.x.toFixed(4), cam.y.toFixed(4), renderer.w, renderer.h, renderer.viewScale, renderer.stereo, renderer.showMuscles, food.on, food.x, food.y, food.left, JSON.stringify(renderer.thermal)].join();
        if (running || (onScreen && key !== drawnKey)) renderer.draw(f.body, cam, food, animMs / 1000);
        drawnKey = key;
      }
      else if (rig && map) {
        rig.draw(f.body, muscles, map.glow, cam, Math.min(rig.w, rig.h) / 1.7 * zoom, 0);
      }
    }
    if (map && !mapHidden()) { // hidden connectome: skip its drawing entirely
      map.ablated = ablated;
      map.idle = !inUse;
      mapDt += Math.min(gap, 100) / 1000;
      // not in use: redraw the connectome at a third of the frame rate
      if (inUse || frameNo % 3 === 0) { map.draw(f.v, running ? mapDt : 0); mapDt = 0; }
    }
    busyAcc += f.computeMs;
    busyWall += gap;
    if (busyWall > 500) { busy = Math.min(1, busyAcc / busyWall); busyAcc = 0; busyWall = 0; }
    if (now - rateWall > 1000) { rate = (f.simMs - rateSim) / (now - rateWall); rateSim = f.simMs; rateWall = now; }
    const wall = (now - wallStart) / 1000;
    recorder?.update(f);
    updateState(f);
    if (thermal) {
      const T = thermal.t0 + thermal.gx * f.body[0];
      const seek = Math.abs(T - thermal.tc) < 0.5 ? 'at its preferred temperature' : T < thermal.tc ? 'colder than it likes: seeking warmth' : 'warmer than it likes: seeking cold';
      $('tempRead').textContent = `head ${T.toFixed(1)} °C, prefers ${thermal.tc.toFixed(1)} °C (${seek})`;
    }
    hud.textContent = `sim ${(f.simMs / 1000).toFixed(1)} s   ${Math.round(f.stepsPerSec).toLocaleString('en-US')} steps/s   ${rate.toFixed(1)}x realtime (asked ${timescale.toFixed(1)}x)   ${sim.simd ? 'SIMD' : 'scalar'}${renderScale < 1 ? `   view ${Math.round(renderScale * 100)}%` : ''}${inUse ? '   simple view' : ''}` +
      (sim.error ? `\nERROR ${sim.error}` : '');
    if (now - lastDrawerT > 100) { lastDrawerT = now; drawer.update(f, { stats, rate, busy, spf: f.steps, simd: sim.simd, lastFrameMs, wallSec: wall }, now); }
  }
  requestAnimationFrame(loop);
}

// Headless verification mode: ?selftest=<frames>. Steps the simulation without rAF or worker
// timing (which virtual-time headless runs do not advance) and prints a JSON report.
async function selftest(n) {
  const out = document.createElement('pre');
  out.id = 'selftest';
  document.body.append(out);
  const report = { ok: false };
  try {
    const { detectSimd, pickWasmUrl } = await import('./loader.js');
    const url = new URL(pickWasmUrl(detectSimd(), location.search), location.href).href;
    const { instance } = await WebAssembly.instantiate(await (await fetch(url)).arrayBuffer(), {});
    const x = instance.exports;
    x.init(1);
    let steps = 0;
    for (let i = 0; i < n; i++) steps += x.step_ms(16.7, 1_000_000);
    const m = new Float32Array(x.memory.buffer, x.metrics_ptr(), 21).slice();
    const v = new Float32Array(x.memory.buffer, x.v_ptr(), 302);
    report.ok = v.every(Number.isFinite);
    Object.assign(report, { frames: n, steps, simSec: x.sim_ms() / 1000, gaitHz: m[0], speed: m[1], bodyLength: m[8], wasm: url.split('/').pop() });
  } catch (e) {
    report.error = String(e && e.stack ? e.stack : e);
  }
  out.textContent = JSON.stringify(report);
}

if (params.has('selftest')) selftest(Number(params.get('selftest')) || 600);
else requestAnimationFrame(loop);
