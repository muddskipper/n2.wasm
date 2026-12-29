// The neuron viewer: all 302 cells and every mapped connection, drawn with WebGL and driven by the live worm.
import D from './connections.js';
import places from './positions.js';
import * as worm from './engine.js';

const N = 302, $ = (s) => document.querySelector(s), box = $('#viewer');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const JOBS = ['sensory neuron', 'interneuron', 'motor neuron'], TITLES = ['Senses', 'Logic', 'Movement'];
const RGB = [[84, 214, 255], [255, 205, 64], [255, 92, 150]], css = (j, a = 1) => `rgba(${RGB[j]},${a})`;
const ROLE = {
  AVA: 'In real worms, this pair drives backing up.', AVB: 'In real worms, this pair drives crawling forward.', AVD: 'In real worms, it passes head touch on to the cells that drive backing up.', AVE: 'In real worms, it helps drive backing up.', PVC: 'In real worms, it passes tail touch on to the cells that drive crawling forward.',
  DB: 'Bends the body toward its back when crawling forward.', VB: 'Bends the body toward its belly when crawling forward.', DA: 'In real worms, it bends the body toward its back when backing up.', VA: 'In real worms, it bends the body toward its belly when backing up.',
  DD: 'Relaxes one side of the body while the other side bends.', VD: 'Relaxes one side of the body while the other side bends.', ALM: 'Feels a gentle touch on the front half of the body.', AVM: 'Feels a gentle touch on the front half of the body.', PLM: 'Feels a gentle touch on the back half of the body.',
  ASE: 'Tastes salt.', AWA: 'Smells food.', AWC: 'Smells food, mostly when the smell fades.', RIA: 'Helps steer the head.', RMD: 'Bends the neck.', RIM: 'Involved in the switch between forward and backward. Its exact role is debated.',
  AFD: 'Feels temperature.', ASH: 'Senses danger and pain.', AIY: 'Passes smell and temperature on toward steering.', AIB: 'Helps trigger turns.', FLP: 'Feels a harsh touch on the head.', PVD: 'Feels a harsh touch on the body.', URX: 'Senses oxygen.',
};
const PLAIN = ['Picks up something about the world or the body.', 'Passes signals between other neurons.', 'Connects to muscles.'];
const CIRCUITS = [
  ['Everything', null], ['Crawl forward', ['AVB', 'PVC', 'DB', 'VB']], ['Back up', ['AVA', 'AVD', 'AVE', 'DA', 'VA']], ['Feel a touch', ['ALM', 'AVM', 'PLM', 'PVD', 'FLP']],
  ['Find food', ['ASE', 'AWA', 'AWC', 'AIY', 'AIZ', 'RIA']], ['Feel temperature', ['AFD', 'AIY', 'AIZ', 'RIA']], ['Steer the head', ['SMDD', 'SMDV', 'RMD', 'RMDD', 'RMDV', 'SMBD', 'SMBV', 'RME']],
];
const quiet = new Set(D.calm);

/* ---------- connections ---------- */
const E = []; // [from, to, kind (0 excites, 1 calms, 2 electrical), synapses]
for (let k = 0; k < D.syn.length; k += 3) E.push([D.syn[k], D.syn[k + 1], quiet.has(D.syn[k]) ? 1 : 0, D.syn[k + 2]]);
const CHEM = E.length;
for (let k = 0; k < D.gap.length; k += 3) E.push([D.gap[k], D.gap[k + 1], 2, D.gap[k + 2]]);
const out = Array.from({ length: N }, () => []), into = Array.from({ length: N }, () => []), elec = Array.from({ length: N }, () => []), busy = new Float32Array(N);
E.forEach(([a, b, k, w]) => { if (k < 2) { out[a].push([b, w]); into[b].push([a, w]); } else { elec[a].push([b, w]); elec[b].push([a, w]); } busy[a]++; busy[b]++; });
for (const list of [...out, ...into]) list.sort((p, q) => q[1] - p[1]);
const most = Math.max(...busy), nodeSize = Float32Array.from(busy, (n) => 2.1 + 4.6 * Math.sqrt(n / most));

/* ---------- places a neuron can be ---------- */
const kinds = [...new Set(D.cls)], kindOf = D.cls.map((c) => kinds.indexOf(c)), family = kinds.map((_, k) => kindOf.flatMap((q, i) => (q === k ? [i] : [])));
/** Sunflower order inside each job group: the best connected cells sit in the middle. */
function seeds(merged) {
  const at = new Array(N), size = [0, 0, 0];
  for (const j of [0, 1, 2]) {
    const units = merged ? kinds.map((_, k) => k).filter((k) => D.job[family[k][0]] === j).map((k) => family[k]) : D.job.flatMap((q, i) => (q === j ? [[i]] : []));
    const score = (u) => u.reduce((s, i) => s + busy[i], 0);
    units.sort((a, b) => score(b) - score(a)); size[j] = units.length;
    units.forEach((u, k) => { const r = Math.sqrt(k + 0.5), a = k * 2.399963; u.forEach((i) => { at[i] = [j, r * Math.cos(a), r * Math.sin(a)]; }); });
  }
  return { at, size };
}
const plans = [seeds(false), seeds(true)];
const mid3 = (src) => src.map((_, i) => { const f = family[kindOf[i]]; return [0, 1, 2].map((c) => f.reduce((s, m) => s + src[m][c], 0) / f.length); });
// Real head to tail order, with the crowded head stretched so the cells can be told apart.
const byAP = D.body.map((p) => p[1]).sort((a, b) => a - b), rank = (y) => { let k = 0; while (k < N && byAP[k] < y) k++; return k / (N - 1) * 2 - 1; };
// How far a cell can sit to the left or right, along the published worm.
const GIRTH = [[-1, 0.022], [-0.9, 0.034], [-0.8, 0.05], [-0.6, 0.07], [0.5, 0.075], [0.8, 0.045], [1, 0.016]];
const read = (t, y) => { let k = 1; while (k < t.length - 1 && t[k][0] < y) k++; const [a, p] = t[k - 1], [b, q] = t[k]; return p + (q - p) * Math.min(1, Math.max(0, (y - a) / (b - a))); };
const inside = (v) => Math.max(-0.86, Math.min(0.86, v));
const roomy = D.body.map(([x, y], i) => { const g = read(GIRTH, y); return [inside(x / g), 0.03 + 0.94 * (y * 0.45 + rank(y) * 0.55 + 1) / 2, inside(places.v[i])]; });
const BODY = [roomy, mid3(roomy)], WEB = [D.web, mid3(D.web)];

const S = { open: false, view: 'job', merged: false, minW: 3, gap: false, sel: -1, hover: -1, circuit: 0, zoom: 1, pan: [0, 0], yaw: 0.5, pitch: 0.35, held: false, drift: [0, 0] };
let W = 1, H = 1, dpr = 1, area = { x: 0, y: 0, w: 1, h: 1, tall: false };
const pos = new Float32Array(N * 2), from = new Float32Array(N * 2), depth = new Float32Array(N).fill(1), mask = new Float32Array(N).fill(1), wait = new Float32Array(N), pulse = new Float32Array(N).fill(-1e9), rest = new Float32Array(N);
let fly = { t: 1e9, dur: 1100, to: null, done: null }, wires = 0, amount = { job: 1, body: 0, web: 0 }, groups = [];

// "In the body" is the live worm itself, drawn huge and in 3D. For each step from head to tail: `spine` holds the middle line on screen
// and the vector to its back, `flank` the vector to its side, `deep` how far each of those comes toward you, `girth` the radius.
const spine = new Float32Array(4 * N), flank = new Float32Array(4 * N), deep = new Float32Array(3 * N), girth = new Float32Array(N), FAT = 1.9; let face = null;
const turned = (x, y, z, [c, s, cp, sp]) => { const x1 = x * c + z * s, z1 = z * c - x * s; return [x1, y * cp - z1 * sp, y * sp + z1 * cp]; };
function backbone(dt) {
  const b = worm.live().body, A = area, aim = (A.tall ? -Math.PI / 2 : 0) - worm.heading(b), near = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  if (face === null) face = near(aim); face += near(aim - face) * (1 - Math.exp(-dt / 2.5));
  let mx = 0, my = 0; for (let i = 0; i < 24; i++) { mx += b[i] / 24; my += b[24 + i] / 24; }
  const c = Math.cos(face), s = Math.sin(face), R = [Math.cos(S.yaw), Math.sin(S.yaw), Math.cos(S.pitch), Math.sin(S.pitch)], k = (A.tall ? Math.min(A.h * 1.06, A.w * 2.3) : Math.min(A.w * 1.1, A.h * 2.6)) * S.zoom, cx = A.x + A.w / 2 - S.pan[0] * S.zoom, cy = A.y + A.h / 2 - S.pan[1] * S.zoom;
  for (let i = 0; i < N; i++) {
    const u = i / (N - 1), p = worm.along(b, u), h = worm.halfWidth(u) * FAT, dx = p.x - mx, dy = p.y - my, P = turned(dx * c - dy * s, dx * s + dy * c, 0, R), B = turned((p.nx * c - p.ny * s) * h, (p.nx * s + p.ny * c) * h, 0, R), F = turned(0, 0, h, R), f = 2.4 / (2.4 - P[2]) * k;
    spine.set([cx + P[0] * f, cy + P[1] * f, B[0] * f, B[1] * f], 4 * i); flank[4 * i] = F[0] * f; flank[4 * i + 1] = F[1] * f; deep.set([P[2], B[2], F[2]], 3 * i); girth[i] = h * f;
  }
}
function target(i) {
  const m = S.merged ? 1 : 0, A = area, cx = A.x + A.w / 2, cy = A.y + A.h / 2; let x, y, z = 0;
  if (S.view === 'job') { const [j, a, b] = plans[m].at[i], g = groups[j]; x = g.x + a * g.sx - cx; y = g.y + b * g.sy - cy; }
  else if (S.view === 'body') {
    const [side, u, back] = BODY[m][i], n = Math.round(u * (N - 1)), k = 4 * n; z = deep[3 * n] + deep[3 * n + 1] * back + deep[3 * n + 2] * side;
    depth[i] = Math.min(1.35, Math.max(0.42, 1 + z * 1.1)); return [spine[k] + spine[k + 2] * back + flank[k] * side, spine[k + 1] + spine[k + 3] * back + flank[k + 1] * side];
  } else {
    const [px, py, pz] = WEB[m][i], c = Math.cos(S.yaw), s = Math.sin(S.yaw), cp = Math.cos(S.pitch), sp = Math.sin(S.pitch), x1 = px * c + pz * s, z1 = -px * s + pz * c, k = Math.min(A.w, A.h) * (A.tall ? 0.55 : 0.47);
    const y1 = py * cp - z1 * sp; z = py * sp + z1 * cp; const f = 3.2 / (3.2 - z); x = x1 * k * f; y = y1 * k * f;
  }
  depth[i] = S.view === 'job' ? 1 : Math.min(1.35, Math.max(0.42, 1 + z * 0.42));
  return [cx + (x - S.pan[0]) * S.zoom, cy + (y - S.pan[1]) * S.zoom];
}
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
function place(now) {
  for (let i = 0; i < N; i++) {
    const [x, y] = fly.to ? fly.to[i] : target(i), k = calm.matches ? 1 : ease((now - fly.t - wait[i]) / fly.dur);
    pos[2 * i] = from[2 * i] + (x - from[2 * i]) * k; pos[2 * i + 1] = from[2 * i + 1] + (y - from[2 * i + 1]) * k;
  }
}
function travel(dur, spread, order, to = null, done = null) {
  from.set(pos); fly = { t: performance.now(), dur, to, done, end: performance.now() + dur + spread };
  for (let i = 0; i < N; i++) wait[i] = spread * order(i);
}

function size() {
  W = box.clientWidth; H = box.clientHeight; dpr = Math.min(devicePixelRatio || 1, 1.5);
  for (const c of [glc, over]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  const phone = W < 900, r = $('#stagebox').getBoundingClientRect(), q = box.getBoundingClientRect();
  area = { x: r.left - q.left, y: r.top - q.top, w: r.width, h: r.height, tall: r.height > r.width * 0.92 };
  if (phone) area.h = Math.max(200, area.h);
  regroup();
}
/** Three groups, left to right on a wide screen and top to bottom on a phone, so signals flow one way. */
function regroup() {
  const { at, size: n } = plans[S.merged ? 1 : 0], A = area, r = n.map(Math.sqrt), gap = A.tall ? 4.5 : 7, head = A.tall ? 0 : A.w < 500 ? 30 : 46, long = 2 * (r[0] + r[1] + r[2]) + 2 * gap + 1;
  const s = (A.tall ? A.h : A.w) / long, room = (A.tall ? A.w : A.h - 2 * head) / (2 * Math.max(...r) + 1), t = Math.min(room, s * 2.5), one = Math.min(s, room);
  let p = (A.tall ? A.y + A.h / 2 : A.x + A.w / 2) - long * one / 2 + one / 2;
  groups = r.map((q) => { const c = p + q * one; p += (2 * q + gap) * one; return A.tall ? { x: A.x + A.w / 2, y: c, sx: t, sy: one, rx: q * t, ry: q * one } : { x: c, y: A.y + A.h / 2 + 10, sx: one, sy: t, rx: q * one, ry: q * t }; });
}

/* ---------- drawing ---------- */
const glc = $('#wires'), over = $('#names'), ctx = over.getContext('2d');
let gl = null, P = {}, tex = null, data = new Float32Array(N * 5 * 4), vaoE, vaoN; const STEPS = 26;
const HEAD = `#version 300 es
precision highp float; uniform highp sampler2D nodes; uniform vec2 res; uniform float dpr, time;
vec4 A(float i){ return texelFetch(nodes, ivec2(int(i), 0), 0); } vec4 B(float i){ return texelFetch(nodes, ivec2(int(i), 1), 0); }
vec4 clip(vec2 p){ return vec4(p.x / res.x * 2.0 - 1.0, 1.0 - p.y / res.y * 2.0, 0.0, 1.0); }
vec3 job(float j){ return j < 0.5 ? vec3(0.33, 0.84, 1.0) : j < 1.5 ? vec3(1.0, 0.78, 0.22) : vec3(1.0, 0.33, 0.57); }
`;
const EV = HEAD + `in vec2 q; in vec4 e; uniform float fade, minw, sel, gapOn, stream, focus; uniform float bend, follow; uniform vec2 axis; out vec4 c; out float vt, vs, age, hot;
vec2 curve(vec2 a, vec2 b, float t){ vec2 d = b - a, bow = vec2(-d.y, d.x) * (e.x < e.y ? bend : -bend), al = axis * dot(d, axis) * 0.55;
  vec2 c1 = mix(a + d * 0.33 + bow, a + al, stream), c2 = mix(a + d * 0.67 + bow, b - al, stream); float u = 1.0 - t; return u*u*u*a + 3.0*u*u*t*c1 + 3.0*u*t*t*c2 + t*t*t*b; }
// Inside the body, wires follow the worm: down to the belly cord, along it, and back up.
  vec4 row(float u, int r){ float f = clamp(u, 0.0, 1.0) * 301.0, k = min(floor(f), 300.0); return mix(texelFetch(nodes, ivec2(int(k), r), 0), texelFetch(nodes, ivec2(int(k) + 1, r), 0), f - k); }
vec2 within(float u, vec2 o){ vec4 m = row(u, 3); return m.xy + m.zw * o.x + row(u, 4).xy * o.y; }
vec2 path(vec2 a, vec2 b, float t){ vec2 p = curve(a, b, t); if (follow < 0.01) return p;
  vec3 ca = texelFetch(nodes, ivec2(int(e.x), 2), 0).xyz, cb = texelFetch(nodes, ivec2(int(e.y), 2), 0).xyz; float far = abs(ca.x - cb.x), h = fract(sin(e.x * 12.99 + e.y * 78.23) * 43758.5), pull = pow(4.0 * t * (1.0 - t), 0.55) * smoothstep(0.02, 0.22, far) * 0.92;
  vec2 lane = vec2(h, fract(h * 57.31)) - 0.5; float tt = t * t * (3.0 - 2.0 * t);
  vec2 o = mix(mix(ca.yz, cb.yz, tt), vec2(-0.5, 0.0) + lane * vec2(0.8, 1.0), pull) + (1.0 - smoothstep(0.02, 0.22, far)) * lane * 4.0 * t * (1.0 - t);
  vec2 q = within(mix(ca.x, cb.x, tt), o) + mix(a - within(ca.x, ca.yz), b - within(cb.x, cb.yz), t); return mix(p, q, follow); }
void main(){
  vec4 a = A(e.x), b = A(e.y), a2 = B(e.x), b2 = B(e.y); float mine = sel < 0.0 ? 0.0 : (e.x == sel || e.y == sel) ? 1.0 : 0.0, w = min(e.w / 14.0, 1.0);
  bool off = e.z > 1.5 ? gapOn < 0.5 && mine < 0.5 : e.w < minw && mine < 0.5; if (e.z > 1.5 && gapOn < 0.5) off = true;
  float both = a.w * b.w, al = (0.014 + 0.15 * w * w + 0.05 * w); if (e.z > 1.5) al *= 0.7;
  al *= mix(1.0, both > 0.9 ? 7.0 : 0.16, focus); if (sel >= 0.0) al = mine > 0.5 ? 0.36 + 0.5 * w : al * 0.2;
  if (a2.y > 0.5 || b2.y > 0.5) al *= 0.15;
  al *= mix(1.0, mine > 0.5 ? 0.34 : focus > 0.5 ? 0.3 : 0.17, follow);
  c = vec4(e.z > 1.5 ? vec3(0.45, 1.0, 0.55) : e.z > 0.5 ? vec3(0.68, 0.52, 1.0) : job(a2.z), al * fade * min(a2.w, b2.w)); age = a2.x; vt = q.x; vs = q.y; hot = mine;
  vec2 p = path(a.xy, b.xy, q.x), d = path(a.xy, b.xy, min(1.0, q.x + 0.02)) - path(a.xy, b.xy, max(0.0, q.x - 0.02)); float l = max(length(d), 1e-4);
  float wide = (mine > 0.5 ? 1.1 + 2.6 * w : 0.85 + 0.9 * w) + 0.6; gl_Position = off ? vec4(2.0, 2.0, 0.0, 1.0) : clip(p + vec2(-d.y, d.x) / l * q.y * wide);
}`;
const EF = `#version 300 es
precision highp float; in vec4 c; in float vt, vs, age, hot; uniform float time; out vec4 o;
void main(){ float s = 1.0 - smoothstep(0.35, 1.0, abs(vs)), head = age / 0.62, g = age < 0.95 ? exp(-pow((vt - head) * (vt > head ? 16.0 : 5.5), 2.0)) * (1.0 - age * 0.5) : 0.0;
  float run = hot * 0.75 * pow(0.5 + 0.5 * sin((vt * 3.0 - time * 1.3) * 6.2832), 6.0); float a = c.a * (1.0 + 7.0 * g + 1.6 * run); o = vec4((c.rgb + (g * 0.5 + run * 0.35)) * a * s, 0.0); o.a = min(1.0, max(o.r, max(o.g, o.b))); }`;
const NV = HEAD + `in float id; uniform float sel, hov, look; out vec3 col; out float up, core, dead, pick, dim; 
void main(){ vec4 a = A(id), b = B(id); up = a.z; dead = b.y; col = job(b.z); pick = id == sel ? 1.0 : id == hov ? 0.6 : 0.0; dim = a.w * min(1.0, b.w);
  float r = look * b.w * (1.0 + 0.9 * up) + pick * 2.5, full = r * (3.4 + 3.0 * up) + 6.0; core = r / full; gl_Position = clip(a.xy); gl_PointSize = 2.0 * full * dpr; }`;
const NF = `#version 300 es
precision highp float; in vec3 col; in float up, core, dead, pick, dim; out vec4 o;
void main(){ float d = length(gl_PointCoord - 0.5) * 2.0, e = fwidth(d) * 1.2, body = 1.0 - smoothstep(core - e, core + e, d), halo = pow(max(0.0, 1.0 - d), 2.6) * (0.04 + 0.97 * up + 0.3 * pick);
  float ring = (1.0 - smoothstep(0.0, e * 1.6, abs(d - core * 1.75))) * step(0.9, pick);
  vec3 c = dead > 0.5 ? vec3(1.0, 0.25, 0.2) * (1.0 - smoothstep(0.0, e * 1.8, abs(d - core))) : mix(col, vec3(1.0), 0.90 * up) * body * (0.40 + 0.60 * max(up, pick)) + col * halo; c = (c + ring) * dim; o = vec4(c, max(dead > 0.5 ? 0.0 : body * dim, min(1.0, max(c.r, max(c.g, c.b)) * 0.8))); }`;
function setup() {
  gl = glc.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' }); if (!gl) return false;
  const prog = (vs, fs, names) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); } names.forEach((n, i) => gl.bindAttribLocation(p, i, n)); gl.linkProgram(p); const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); } return { p, u }; };
  P = { e: prog(EV, EF, ['q', 'e']), n: prog(NV, NF, ['id', 'look0']) };
  const buf = (a) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW); return b; };
  vaoE = gl.createVertexArray(); gl.bindVertexArray(vaoE); const strip = []; for (let k = 0; k <= STEPS; k++) strip.push(k / STEPS, -1, k / STEPS, 1);
  buf(new Float32Array(strip)); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  buf(new Float32Array(E.flat())); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(1, 1);
  vaoN = gl.createVertexArray(); gl.bindVertexArray(vaoN); buf(Float32Array.from({ length: N }, (_, i) => i)); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 1, gl.FLOAT, false, 0, 0);
  tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); return true;
}
function paint(now) {
  const secs = now / 1000;
  for (let i = 0; i < N; i++) {
    const up = worm.jump(i), k = 4 * i, m = 4 * (N + i);
    if (up > 0.45 && now > rest[i]) { rest[i] = now + 900 + 500 * Math.random(); pulse[i] = now; }
    data[k] = pos[2 * i]; data[k + 1] = pos[2 * i + 1]; data[k + 2] = Math.max(up, Math.exp(-(now - pulse[i]) / 260) * 0.8); data[k + 3] = mask[i];
    data[m] = (now - pulse[i]) / 1000; data[m + 1] = worm.silenced.has(i) ? 1 : 0; data[m + 2] = D.job[i]; data[m + 3] = depth[i];
    const [side, u, back] = BODY[S.merged ? 1 : 0][i]; data[k + 8 * N] = u; data[k + 8 * N + 1] = back; data[k + 8 * N + 2] = side;
  }
  data.set(spine, 12 * N); data.set(flank, 16 * N);
  gl.viewport(0, 0, glc.width, glc.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, N, 5, 0, gl.RGBA, gl.FLOAT, data);
  const { e, n } = P, base = (u) => { gl.uniform2f(u.res, W, H); gl.uniform1f(u.dpr, dpr); gl.uniform1f(u.time, calm.matches ? 0 : secs % 1000); };
  gl.blendFunc(gl.ONE, gl.ONE);
  if (wires > 0.01) {
    gl.useProgram(e.p); base(e.u); gl.uniform1f(e.u.fade, wires * Math.min(1, area.w * area.h / 380000) ** 0.55); gl.uniform1f(e.u.minw, S.minW); gl.uniform1f(e.u.sel, S.sel); gl.uniform1f(e.u.gapOn, S.gap ? 1 : 0); gl.uniform1f(e.u.stream, amount.job); gl.uniform1f(e.u.bend, 0.13); gl.uniform1f(e.u.follow, amount.body); gl.uniform1f(e.u.focus, S.circuit ? 1 : 0); gl.uniform2f(e.u.axis, area.tall ? 0 : 1, area.tall ? 1 : 0);
    gl.bindVertexArray(vaoE); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * (STEPS + 1), E.length);
  }
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(n.p); base(n.u); gl.uniform1f(n.u.sel, S.sel); gl.uniform1f(n.u.hov, S.hover); gl.bindVertexArray(vaoN);
  const z = Math.sqrt(S.zoom) * (area.w < 500 ? 0.72 : 1);
  for (let b = 0; b < 6; b++) { gl.uniform1f(n.u.look, (3.1 + b * 1.05) * z); for (const [s, c] of RUNS[b]) gl.drawArrays(gl.POINTS, s, c); }
}
/** Cells drawn in six size classes, as runs of neighbouring indices. */
const RUNS = Array.from({ length: 6 }, () => []);
nodeSize.forEach((s, i) => { const r = RUNS[Math.min(5, Math.max(0, Math.round((s - 2.2) / 0.9)))], l = r[r.length - 1]; if (l && l[0] + l[1] === i) l[1]++; else r.push([i, 1]); });

const FONT = '"Hanken Grotesk",system-ui,sans-serif';
function names(now) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  if (amount.body > 0.02) outline();
  if (amount.job > 0.08 && !S.leaving) groups.forEach((g, j) => {
    const x = area.x + area.w / 2 + (g.x - area.x - area.w / 2 - S.pan[0]) * S.zoom, y = area.y + area.h / 2 + ((area.tall ? g.y : g.y - g.ry - (area.w < 500 ? 16 : 34)) - area.y - area.h / 2 - S.pan[1]) * S.zoom, n = plans[S.merged ? 1 : 0].size[j];
    ctx.globalAlpha = (S.sel >= 0 ? 0.55 : 1) * amount.job * wires * Math.min(1, Math.max(0, (S.zoom - 0.5) / 0.15)); ctx.textAlign = area.tall ? 'left' : 'center'; ctx.font = `650 ${area.w < 500 ? 14 : 21}px ${FONT}`; ctx.fillStyle = css(j);
    if (area.tall) { const yy = y - (g.ry + 4) * S.zoom; ctx.fillText(`${TITLES[j]}, ${n}`, area.x + 4, Math.max(area.y + 10, yy)); } else { const t = `${TITLES[j]}, ${n}`, w = ctx.measureText(t).width / 2; ctx.fillText(t, S.zoom > 1.05 ? x : Math.min(area.x + area.w - w, Math.max(area.x + w, x)), y); }
  });
  ctx.globalAlpha = 1; ctx.textAlign = 'center';
  const want = new Map(), add = (i, p) => { if (i >= 0 && !(want.get(i) >= p)) want.set(i, p); };
  if (S.sel >= 0) { out[S.sel].slice(0, 7).forEach(([i]) => add(i, 2)); into[S.sel].slice(0, 7).forEach(([i]) => add(i, 2)); add(S.sel, 4); }
  else if (S.circuit) { const seen = new Set(); mask.forEach((m, i) => { if (m > 0.9 && (!seen.has(D.cls[i]) || S.zoom > 1.6)) { seen.add(D.cls[i]); add(i, 2); } }); }
  else HUBS.slice(0, Math.round((area.w < 500 ? 5 : 12) * S.zoom ** 1.4)).forEach((i) => add(i, 1));
  add(S.hover, 5);
  if (amount.web > 0.6 && S.view === 'web' && S.sel < 0 && !S.circuit) { // the throat's own small nervous system floats free of the rest
    let x = 0, y = 0; for (const i of THROAT) { x += pos[2 * i] / THROAT.length; y = Math.max(y, pos[2 * i + 1]); }
    ctx.globalAlpha = wires * amount.web; ctx.font = `650 15px ${FONT}`; ctx.lineJoin = 'round'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.fillStyle = '#ffe2a0'; const t = 'The throat has its own small nervous system', w = ctx.measureText(t).width / 2; x = Math.min(area.x + area.w - w, Math.max(area.x + w, x)); ctx.strokeText(t, x, y + 26); ctx.fillText(t, x, y + 26); ctx.globalAlpha = 1;
  }
  const taken = []; ctx.lineJoin = 'round';
  for (const [i, p] of [...want].sort((a, b) => b[1] - a[1])) {
    const x = pos[2 * i], y = pos[2 * i + 1], big = p >= 4, t = p === 5 && i !== S.sel ? `${label(i)}, ${JOBS[D.job[i]]}` : label(i); ctx.font = `${big ? 700 : 600} ${big ? 17 : 13.5}px ${FONT}`;
    const w = ctx.measureText(t).width / 2 + 5, r = nodeSize[i] * Math.sqrt(S.zoom) + (big ? 14 : 8), yy = y - r, b = [x - w, yy - 15, x + w, yy + 5];
    if (p < 4 && taken.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])) continue; taken.push(b);
    ctx.globalAlpha = wires; if (big) { const w = ctx.measureText(t).width; ctx.fillStyle = 'rgba(3,7,10,.88)'; ctx.beginPath(); ctx.roundRect(x - 7 - (ctx.textAlign === 'center' ? w / 2 : 0), yy - 16, w + 14, 23, 5); ctx.fill(); } ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.strokeText(t, x, yy); ctx.fillStyle = big ? '#fff' : `rgb(${RGB[D.job[i]].map((c) => Math.round(c * 0.4 + 153))})`; ctx.fillText(t, x, yy);
  }
  ctx.globalAlpha = 1;
}
const THROAT = D.names.flatMap((n, i) => (/^(I[1-6][LR]?|M[1-5][LR]?|MCL|MCR|MI|NSML|NSMR)$/.test(n) ? [i] : []));
const HUBS = [...busy.keys()].sort((a, b) => busy[b] - busy[a]);
const label = (i) => (S.merged && family[kindOf[i]].length > 1 ? D.cls[i] : D.names[i]);
/** The worm's outline around its cells when they sit where they do in the real body. */
function outline() {
  const skin = new Path2D(), belly = new Path2D(); for (let i = 0; i < N; i++) { const x = spine[4 * i], y = spine[4 * i + 1], r = Math.max(0.5, girth[i] * 1.06); skin.moveTo(x + r, y); skin.arc(x, y, r, 0, 7); if (r > 14) { belly.moveTo(x + r - 12, y); belly.arc(x, y, r - 12, 0, 7); } }
  ctx.globalAlpha = amount.body * wires; ctx.strokeStyle = 'rgba(190,235,240,.62)'; ctx.lineWidth = 3; ctx.stroke(skin);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = '#000'; ctx.fill(skin); ctx.globalCompositeOperation = 'source-over'; // keeps only the outer edge, whatever the angle
  ctx.globalAlpha = amount.body * wires; ctx.fillStyle = 'rgba(130,205,220,.085)'; ctx.fill(skin); ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fill(belly); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
}

/* ---------- side panels ---------- */
const past = []; let lastMs = -1, told = 0;
function remember() { const f = worm.live(); if (!f.v || f.simMs === lastMs) return; lastMs = f.simMs; past.push([f.simMs, f.v]); while (past.length > 2 && f.simMs - past[0][0] > 8000) past.shift(); }
function trace() {
  if (S.sel < 0) return; const c = $('#trace'), x = c.getContext('2d'), w = c.clientWidth, h = c.clientHeight, d = dpr; if (c.width !== Math.round(w * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
  x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, w, h); if (past.length < 2) return;
  let lo = 1e9, hi = -1e9; for (const [, v] of past) { lo = Math.min(lo, v[S.sel]); hi = Math.max(hi, v[S.sel]); } const m = (lo + hi) / 2, half = Math.max(5, (hi - lo) / 2 * 1.15), end = past[past.length - 1][0];
  x.strokeStyle = css(D.job[S.sel]); x.lineWidth = 2; x.lineJoin = 'round'; x.beginPath(); for (const [t, v] of past) x.lineTo(w - 5 - (end - t) / 8000 * (w - 5), h / 2 - (v[S.sel] - m) / half * (h / 2 - 5)); x.stroke();
  const v = past[past.length - 1][1][S.sel]; x.fillStyle = '#fff'; x.beginPath(); x.arc(w - 5, h / 2 - (v - m) / half * (h / 2 - 5), 4, 0, 7); x.fill(); $('#volts').textContent = `${v.toFixed(0)} mV`;
}
const row = (i, w, max, unit = '') => `<li><button data-cell="${i}"><b>${D.names[i]}</b><i><s style="width:${Math.max(4, 100 * w / max)}%;background:${css(D.job[i])}"></s></i><span>${w}${unit}</span></button></li>`;
const list = (all, id) => { const show = S.all === id ? all : all.slice(0, 5); return `<ol>${show.map(([i, w]) => row(i, w, all[0][1])).join('')}</ol>${all.length > 5 && S.all !== id ? `<button class="more" data-all="${id}">Show all ${all.length}</button>` : ''}`; };
function card() {
  const i = S.sel, one = $('#one'), none = $('#none'); one.hidden = i < 0; none.hidden = i >= 0; box.classList.toggle('has', i >= 0); worm.mark(i); if (i < 0) return;
  const side = /L$/.test(D.names[i]) && D.names[i] !== D.cls[i] ? 'left side' : /R$/.test(D.names[i]) && D.names[i] !== D.cls[i] ? 'right side' : '';
  $('#cname').textContent = D.names[i]; $('#cjob').innerHTML = `<i style="background:${css(D.job[i])}"></i>${JOBS[D.job[i]]}${side ? ', ' + side : ''}${quiet.has(i) ? ', inhibits its targets' : ''}`; $('#crole').textContent = ROLE[D.cls[i]] || PLAIN[D.job[i]];
  $('#mute').textContent = worm.silenced.has(i) ? 'Turn it back on' : 'Silence it';
  $('#talks').innerHTML = `<h3>Talks to ${out[i].length}<span>synapses</span></h3>${out[i].length ? list(out[i], 'out') : '<p>No synapses onto other neurons.</p>'}<h3>Listens to ${into[i].length}<span>synapses</span></h3>${into[i].length ? list(into[i], 'in') : '<p>No synapses from other neurons.</p>'}${elec[i].length ? `<p>Also joined electrically to ${elec[i].length} ${elec[i].length > 1 ? 'cells' : 'cell'}.</p>` : ''}`;
}
function select(i) {
  const had = S.sel >= 0; S.sel = i; S.all = null; sheet(false); if (i < 0) full(false); card(); if (i >= 0) $('#info').scrollTop = 0;
  if (small.matches && S.open && !S.leaving && had !== (i >= 0)) { size(); travel(420, 0, () => 0); } // the card takes some room, so the graph shifts to stay whole
}
/* On a small screen, search, circuits and switches wait in a sheet behind one button. */
const small = matchMedia('(max-width: 899px)'), full = (on) => { box.classList.toggle('full', on); $('#details').setAttribute('aria-expanded', on); $('#details').textContent = on ? 'Less' : 'Details'; };
const sheet = (on) => { $('#sheet').hidden = !on; box.classList.toggle('sheet', on); $('#options').setAttribute('aria-expanded', on); };
const [findBox, circuitBox, strongBox] = [$('.find'), $('#circuits'), $('#strong').parentNode];
function arrange() { sheet(false); const extras = [strongBox, $('#gaps'), $('#pairs'), $('#wake')]; if (small.matches) $('#sheet').append(findBox, circuitBox, ...extras); else { $('#left').prepend(findBox, circuitBox); $('.tools').append(...extras, $('#options')); } }
small.addEventListener('change', arrange);
function circuit(k) { S.circuit = k; const set = CIRCUITS[k][1]; for (let i = 0; i < N; i++) mask[i] = !set || set.includes(D.cls[i]) ? 1 : 0.16; document.querySelectorAll('#circuits button').forEach((b, n) => b.setAttribute('aria-pressed', n === k)); if (S.sel >= 0 && mask[S.sel] < 0.9) select(-1); }
function view(v) { if (v === S.view) return; S.view = v; reset(); if (v === 'body') { face = null; backbone(0); } travel(1000, 380, (i) => (D.body[i][1] + 1) / 2); document.querySelectorAll('#views button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === v)); tip(v); }
const TIPS = { job: ['The best connected cells sit in the middle of each group.', 'move'], body: ['The live worm, up close. I stretched its crowded head and drew it fatter.', 'rotate'], web: ['Cells that share the most connections sit close together.', 'rotate'] };
const tip = (v) => { const touch = matchMedia('(pointer: coarse)').matches, [what, does] = TIPS[v]; $('#tip').innerHTML = `${what} <b>Drag to ${does}, ${touch ? 'pinch' : 'scroll'} to zoom.</b>`; $('#tip').getAnimations().forEach((a) => { a.cancel(); a.play(); }); };
const solid = () => S.view !== 'job', turnUp = (a) => { S.pitch = Math.max(-1.45, Math.min(1.45, S.pitch + a)); };
const reset = () => { S.zoom = 1; S.pan = [0, 0]; S.held = false; S.drift = [0, 0]; if (S.view === 'web') { S.yaw = 0.5; S.pitch = 0.35; } if (S.view === 'body') S.yaw = S.pitch = 0; };
const level = () => { reset(); travel(600, 0, () => 0); };
const hold = () => { S.held = true; };
function zap(i) { pulse[i] = performance.now(); rest[i] = pulse[i] + 900; worm.fire([i]); }
const silence = (i) => { worm.silence(i, !worm.silenced.has(i)); card(); $('#wake').hidden = !worm.silenced.size; $('#wake').textContent = worm.silenced.size > 1 ? `Turn all ${worm.silenced.size} back on` : 'Turn it back on'; };

/* ---------- loop ---------- */
let last = 0, near60 = 0;
function loop(now) {
  if (!S.open) return; requestAnimationFrame(loop); const moving = now < fly.end + 200 || now - near60 < 400, gap = now - last; if (gap < (moving ? 12 : 30)) return; last = now; const dt = Math.min(0.1, gap / 1000);
  if (!calm.matches && !drag) {
    if (S.held) { S.yaw += S.drift[0] * dt; turnUp(S.drift[1] * dt); S.drift[0] *= Math.exp(-dt / 0.35); S.drift[1] *= Math.exp(-dt / 0.35); } // it coasts to a stop
    else if (S.view === 'web') S.yaw += dt * 0.07; else if (S.view === 'body') { S.yaw = 0.42 * Math.sin((now - fly.t) / 3400); S.pitch = 0.30 * Math.sin((now - fly.t) / 2700); } // a slow sway shows it is solid
  }
  for (const k of ['job', 'body', 'web']) amount[k] += ((S.view === k ? 1 : 0) - amount[k]) * (1 - Math.exp(-dt / 0.28));
  const on = S.leaving ? 0 : now > fly.t + fly.dur * 0.55 ? 1 : fly.first ? 0 : 0.35; wires += (on - wires) * (1 - Math.exp(-dt / (S.leaving ? 0.09 : 0.32)));
  if (S.view === 'body' || amount.body > 0.01) backbone(dt); place(now); paint(now); names(now);
  $('#level').hidden = !S.held; if (now - told > 90) { told = now; trace(); if (S.sel < 0) live(now); }
  if (fly.done && now > fly.end) { const f = fly.done; fly.done = null; f(); }
}
setInterval(() => { if (!document.hidden) remember(); }, 60);
let ranked = 0; const heat = new Float32Array(N);
function live(now) { for (let i = 0; i < N; i++) heat[i] += (worm.jump(i) - heat[i]) * (ranked ? 0.12 : 1); if (now - ranked < 700) return; if (Math.max(...heat) < 0.05) { ranked = 0; return; } ranked = now; const all = [...heat.keys()].sort((a, b) => heat[b] - heat[a]), top = [0, 1, 2].flatMap((j) => all.filter((i) => D.job[i] === j).slice(0, 3)), m = Math.max(0.05, heat[all[0]]); $('#busy').innerHTML = top.map((i) => `<li><button data-cell="${i}"><b>${D.names[i]}</b><i><s style="width:${100 * Math.sqrt(heat[i] / m)}%;background:${css(D.job[i])}"></s></i></button></li>`).join(''); }

/* ---------- open and close: the cells fly out of the worm and back into it ---------- */
let home = null, ro = null;
export function open(mountBack) {
  if (S.open) return; if (!gl && !setup()) { alert2(); return; } const start = worm.spots(); home = mountBack; box.hidden = false; document.body.classList.add('viewing'); $('#root').inert = true;
  requestAnimationFrame(() => box.classList.add('on')); S.open = true; S.leaving = false; wires = 0; size(); start.forEach(([x, y], i) => { pos[2 * i] = x; pos[2 * i + 1] = y; });
  travel(1250, 550, (i) => (D.body[i][1] + 1) / 2); fly.first = true; ro ||= new ResizeObserver(() => S.open && size()); ro.observe(box); card(); $('#shut').focus({ preventScroll: true });
  const pip = $('#pip'); worm.mount({ canvas: pip.querySelector('canvas'), stage: pip, look: 'photo', fill: 0.86, fillH: 0.86, onStatus: (s) => { $('#pipnow').textContent = s.text; $('#hold').textContent = worm.isPaused() ? 'Play' : 'Pause'; } });
  last = 0; requestAnimationFrame(loop);
}
export function close() {
  if (!S.open || S.leaving) return; S.leaving = true; select(-1); $('#root').inert = false; home(); const to = worm.spotsNow(); box.classList.remove('on');
  const end = () => { S.open = false; S.leaving = false; box.hidden = true; document.body.classList.remove('viewing'); if (location.hash === '#brain') history.replaceState(null, '', '#worm'); };
  if (calm.matches) return end(); travel(620, 200, (i) => 1 - (D.body[i][1] + 1) / 2, to, end); fly.first = false;
}
function alert2() { const b = document.querySelector('[data-do=brain]'); if (b) b.querySelector('span').textContent = 'This browser can\'t draw the viewer'; }

/* ---------- hands ---------- */
let drag = null, moved = 0; const fingers = new Map();
const hit = (x, y, reach) => { let k = -1, best = reach; for (let i = 0; i < N; i++) { if (mask[i] < 0.5) continue; const d = Math.hypot(pos[2 * i] - x, pos[2 * i + 1] - y) - nodeSize[i] * 0.5; if (d < best) { best = d; k = i; } } return k; };
const zoomAt = (x, y, f) => { const z = Math.min(7, Math.max(0.35, S.zoom * f)), cx = area.x + area.w / 2, cy = area.y + area.h / 2; S.pan[0] += (x - cx) * (1 / S.zoom - 1 / z); S.pan[1] += (y - cy) * (1 / S.zoom - 1 / z); S.zoom = z; near60 = performance.now(); };
const slide = (dx, dy) => { S.pan[0] -= dx / S.zoom; S.pan[1] -= dy / S.zoom; };
over.addEventListener('pointerdown', (e) => { e.preventDefault(); sheet(false); document.activeElement?.blur?.(); if (e.button === 1) return; over.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); drag = { t: e.timeStamp, move: e.button === 2 || e.shiftKey || !solid() }; S.drift = [0, 0]; if (fingers.size === 1) moved = 0; });
over.addEventListener('pointermove', (e) => {
  if (!drag) { S.hover = e.pointerType === 'mouse' ? hit(e.clientX, e.clientY, 13) : -1; over.style.cursor = S.hover >= 0 ? 'pointer' : 'grab'; return; }
  const was = fingers.get(e.pointerId); if (!was) return; const dx = e.clientX - was[0], dy = e.clientY - was[1];
  if (fingers.size === 2) { const [o] = [...fingers].filter(([k]) => k !== e.pointerId).map(([, v]) => v), d0 = Math.hypot(was[0] - o[0], was[1] - o[1]), d1 = Math.hypot(e.clientX - o[0], e.clientY - o[1]); slide(dx / 2, dy / 2); zoomAt((e.clientX + o[0]) / 2, (e.clientY + o[1]) / 2, d1 / Math.max(1, d0)); moved = 99; hold(); }
  else if ((moved += Math.hypot(dx, dy)) > 4) {
    over.style.cursor = 'grabbing'; hold(); if (drag.move) slide(dx, dy);
    else { const k = 0.007, dt = Math.max(8, e.timeStamp - drag.t) / 1000; S.yaw += dx * k; turnUp(-dy * k); S.drift = [0.6 * S.drift[0] + 0.4 * dx * k / dt, 0.6 * S.drift[1] - 0.4 * dy * k / dt]; }
  }
  fingers.set(e.pointerId, [e.clientX, e.clientY]); drag.t = e.timeStamp; near60 = performance.now();
});
const lift = (e) => { fingers.delete(e.pointerId); if (!fingers.size) { if (e.type === 'pointerup' && moved <= 4) { const i = hit(e.clientX, e.clientY, e.pointerType === 'mouse' ? 13 : 24); select(i); } if (drag && e.timeStamp - drag.t > 90) S.drift = [0, 0]; near60 = performance.now() + 900; drag = null; over.style.cursor = 'grab'; } };
over.addEventListener('pointerup', lift); over.addEventListener('pointercancel', lift); over.addEventListener('pointerleave', () => { if (!drag) S.hover = -1; });
over.addEventListener('wheel', (e) => { e.preventDefault(); hold(); zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0014)); }, { passive: false });
for (const t of ['contextmenu', 'dragstart', 'selectstart', 'mousedown']) over.addEventListener(t, (e) => e.preventDefault());
over.addEventListener('dblclick', level);

$('#circuits').innerHTML = CIRCUITS.map(([t], k) => `<button data-circuit="${k}" aria-pressed="${!k}">${t}</button>`).join('');
arrange(); tip('job');
box.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.cell) { select(+d.cell); if (mask[+d.cell] < 0.9) circuit(0); find.value = ''; hits(); }
  if (d.all) { S.all = d.all; card(); } if (d.circuit) { circuit(+d.circuit); sheet(false); } if (d.view) view(d.view);
  if (b.id === 'zap') zap(S.sel); if (b.id === 'mute') silence(S.sel); if (b.id === 'shut') close(); if (b.id === 'level') level(); if (b.id === 'in' || b.id === 'out') { hold(); zoomAt(area.x + area.w / 2, area.y + area.h / 2, b.id === 'in' ? 1.4 : 1 / 1.4); } if (b.id === 'drop') select(-1); if (b.id === 'options') sheet($('#sheet').hidden); if (b.id === 'details') full(!box.classList.contains('full')); if (b.id === 'hold') worm.toggle(); if (b.id === 'feedp') worm.feed();
  if (b.id === 'wake') { for (const i of [...worm.silenced]) worm.silence(i, false); b.hidden = true; card(); }
  if (b.id === 'gaps') { S.gap = !S.gap; b.setAttribute('aria-checked', S.gap); } if (b.id === 'pairs') { S.merged = !S.merged; b.setAttribute('aria-checked', S.merged); regroup(); travel(800, 200, () => Math.random()); }
});
box.addEventListener('pointerover', (e) => { const b = e.target.closest('[data-cell]'); S.hover = b ? +b.dataset.cell : -1; });
$('#strong').addEventListener('input', (e) => { S.minW = +e.target.value; $('#strongv').textContent = `${S.minW}+`; });
const find = $('#find'), found = $('#found');
function hits() { const q = find.value.trim().toUpperCase(); const all = q ? D.names.map((n, i) => [n, i]).filter(([n, i]) => n.startsWith(q) || (ROLE[D.cls[i]] || '').toUpperCase().includes(q)).slice(0, 7) : []; found.innerHTML = all.map(([n, i]) => `<li><button data-cell="${i}"><b>${n}</b><em>${ROLE[D.cls[i]] || JOBS[D.job[i]]}</em></button></li>`).join('') || (q ? '<li><p>No neuron with that name.</p></li>' : ''); found.hidden = !q; }
find.addEventListener('input', hits); find.addEventListener('keydown', (e) => { if (e.key === 'Enter') found.querySelector('button')?.click(); });
addEventListener('keydown', (e) => {
  if (!S.open || e.ctrlKey || e.metaKey || e.altKey) return; const typing = e.target === find;
  if (e.key === 'Escape') { if (typing && find.value) { find.value = ''; hits(); } else if (!$('#sheet').hidden) sheet(false); else if (S.sel >= 0) select(-1); else close(); }
  if (typing) return; if (e.key === '/') { e.preventDefault(); find.focus(); }
  const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], c = [area.x + area.w / 2, area.y + area.h / 2];
  if (way && e.target.id !== 'strong') { e.preventDefault(); hold(); near60 = performance.now() + 300; if (solid() && !e.shiftKey) { S.yaw += way[0] * 0.12; turnUp(-way[1] * 0.12); } else slide(-way[0] * 40, -way[1] * 40); }
  if (e.key === '+' || e.key === '=') { hold(); zoomAt(...c, 1.2); } if (e.key === '-') { hold(); zoomAt(...c, 1 / 1.2); } if (e.key === '0') level();
  if (S.sel >= 0 && /^f$/i.test(e.key)) zap(S.sel); if (S.sel >= 0 && /^s$/i.test(e.key)) silence(S.sel);
});
export const peek = { S, pos, select, view, circuit, names: D.names, chem: CHEM, throat: THROAT, get fly() { return fly; }, links: E.length };
