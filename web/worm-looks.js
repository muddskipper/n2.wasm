// Four ways to draw the same live worm. worm-hero.js runs the simulation and calls draw(env) for each picture.
import { JOB, TO } from './wiring.js';

const TAU = Math.PI * 2;
/** Side to side probing of the nose that the 24 body segments are too coarse to show. Same as the full worm page. */
export function wiggle(u, t) {
  const env = Math.exp(-((u / 0.11) ** 2));
  return env * (0.010 * Math.sin(TAU * 1.35 * t - 9 * u) + 0.006 * Math.sin(TAU * 2.3 * t - 14 * u));
}
/** Point on the body in screen pixels: u from nose (0) to tail (1), v across (-1 to 1). */
function place(e, u, v) {
  const p = e.along(e.frame.body, u), h = e.halfWidth(u) * v + wiggle(u, e.frame.simMs / 1000);
  return e.toScreen(p.x + p.nx * h, p.y + p.ny * h);
}
function cells(e) {
  const out = new Array(302);
  for (let i = 0; i < 302; i++) out[i] = place(e, e.brain.u[i], e.brain.v[i]);
  return out;
}
/** Cells packed together (head, tail) get smaller lights, so a cluster reads as many cells and not one white blob. */
let crowd = null;
const room = (e, i) => (crowd ||= e.brain.u.map((u, a) => { let n = 0; e.brain.u.forEach((w, b) => { if (a !== b && Math.hypot(w - u, (e.brain.v[a] - e.brain.v[b]) * 0.03) < 0.012) n++; }); return 1 / (1 + 0.16 * n); }))[i];
const jump = (e, i) => Math.min(1, Math.max(0, (e.frame.act[i] - e.mean[i]) * 2.2));
/** A soft dot, painted once and then stamped. */
function dot(stops) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  stops.forEach(([at, col]) => g.addColorStop(at, col)); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return c;
}
const stamp = (ctx, img, [x, y], r, a) => { ctx.globalAlpha = a; ctx.drawImage(img, x - r, y - r, 2 * r, 2 * r); };

/* ---------- WebGL: agar plate and the see-through body, from the full worm page's shaders ---------- */
const NOISE = `
float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return s; }
vec3 scope(float g, float warm){ g = clamp((g - 0.5) * 1.12 + 0.52, 0.0, 1.0); return g * vec3(0.83, 0.93, 1.04) * (1.0 + warm * vec3(2.4, 1.9, -3.4)); }
`;
const VS = `#version 300 es
in vec2 p; in vec2 uvv; in vec2 nrm; out vec2 vuv; out vec2 scr; out vec2 vn; uniform vec2 res;
void main(){ vuv = uvv; scr = p; vn = nrm; gl_Position = vec4(p.x / res.x * 2.0 - 1.0, 1.0 - p.y / res.y * 2.0, 0.0, 1.0); }`;
const PLATE_FS = `#version 300 es
precision highp float; in vec2 vuv; in vec2 scr; in vec2 vn; out vec4 o;
uniform vec2 res, mid, cam, spin; uniform float scale, time; uniform vec4 food; uniform int mode; uniform sampler2D uneaten;
${NOISE}
// How much of the food is left here. The mask is soft already; a little grain makes its thin parts look like scattered specks.
float remains(vec2 w){ vec2 t = w - food.xy + 0.5; float k = (t.x < 0.0 || t.y < 0.0 || t.x > 1.0 || t.y > 1.0) ? 1.0 : texture(uneaten, t).r; return clamp(k + 1.1 * k * (1.0 - k) * (noise(w * 150.0) - 0.5), 0.0, 1.0); }
float lawn(vec2 w){ float e = 0.38 + 0.08 * (fbm(w * 6.0) - 0.5); return smoothstep(e, e - 0.12, distance(w, food.xy)) * remains(w) * clamp(food.w, 0.0, 1.0); }
void main(){
  vec2 d = (scr - mid) / scale, w = cam + vec2(d.x * spin.x + d.y * spin.y, -d.x * spin.y + d.y * spin.x);
  vec2 q = scr / res - 0.5; float edge = dot(q, q);
  if (mode == 2) { // dark field: out of focus haze and a little camera noise
    float haze = fbm(w * 1.6 + 4.0);
    vec3 c = mix(vec3(0.008, 0.016, 0.03), vec3(0.016, 0.055, 0.075), haze) * (1.15 - 1.5 * edge);
    if (food.z > 0.5) c += lawn(w) * vec3(0.045, 0.15, 0.075) * (0.65 + 0.7 * fbm(w * 26.0));
    c += (hash(scr + floor(time * 8.0) * 13.0) - 0.5) * 0.016; o = vec4(max(c, 0.0), 1.0); return;
  }
  float base = 0.62 + 0.14 * (fbm(w * 1.3) - 0.5) + 0.07 * (fbm(w * 6.0) - 0.5) + 0.02 * (noise(w * 90.0) - 0.5), warm = 0.0;
  vec2 cell = floor(w * 7.0);
  if (hash(cell) > 0.86) {
    vec2 c = (cell + 0.2 + 0.6 * vec2(hash(cell + 3.1), hash(cell + 7.7))) / 7.0; float r = 0.003 + 0.010 * hash(cell + 1.3);
    base -= (0.10 + 0.18 * hash(cell + 5.5)) * smoothstep(r, r * 0.25, distance(w, c)) * (0.6 + 0.8 * noise(w * 160.0));
  }
  if (food.z > 0.5) {
    float m = lawn(w); base += m * (0.15 + 0.10 * (fbm(w * 22.0) - 0.5)); warm = m * 0.045;
  }
  base *= 1.04 - 0.85 * edge; base += (hash(scr * 1.7 + floor(time * 10.0) * 17.0) - 0.5) * 0.026;
  o = vec4(scope(base, warm), 1.0);
}`;
const BODY_FS = `#version 300 es
precision highp float; in vec2 vuv; in vec2 scr; in vec2 vn; out vec4 o; uniform float time, pump; uniform int mode;
${NOISE}
float blob(float u, float c, float r){ return exp(-pow((u - c) / r, 2.0)); }
void main(){
  float u = vuv.x, v = vuv.y, e = abs(v);
  if (mode == 3) { float s = smoothstep(1.0, 0.15, e) * smoothstep(0.0, 0.05, u) * smoothstep(1.0, 0.86, u); o = vec4(vec3(0.24, 0.13, 0.0), 1.0) * 0.34 * s; return; }
  float alpha = smoothstep(1.0, 1.0 - 2.0 * max(fwidth(v), 1e-4), e), ph = fract(pump);
  float pulse = exp(-pow((ph - 0.12) / 0.07, 2.0)) + 0.35 * exp(-pow((ph - 0.28) / 0.14, 2.0));
  float inner = 0.74 - 0.05 * e * e, tailClear = smoothstep(0.76, 0.92, u);
  float gutSpan = smoothstep(0.215, 0.255, u) * (1.0 - smoothstep(0.80, 0.90, u)), gutW = smoothstep(0.80, 0.50, e), gut = gutSpan * gutW;
  float gran = fbm(vec2(u * 70.0, v * 4.0) + 3.0), grains = noise(vec2(u * 260.0, v * 14.0));
  inner -= gut * (0.30 + 0.20 * (gran - 0.5) + 0.12 * (grains - 0.5)); inner += gutSpan * 0.20 * exp(-v * v * 90.0);
  float gonad = smoothstep(0.30, 0.38, u) * (1.0 - smoothstep(0.70, 0.80, u)) * smoothstep(0.42, 0.62, e) * (1.0 - smoothstep(0.82, 0.95, e));
  inner += gonad * (0.10 - 0.14 * noise(vec2(u * 38.0, v * 8.0 + 9.0)));
  float corpus = blob(u, 0.060, 0.030) * 0.55 + blob(u, 0.105, 0.032) * (0.85 + 0.30 * pulse), bulb = blob(u, 0.205, 0.028) * (0.95 + 0.18 * pulse);
  float phar = max(max(corpus, blob(u, 0.158, 0.028) * 0.35), bulb), mask = step(u, 0.235) * smoothstep(0.95, 0.20, e / max(phar, 0.12)) * smoothstep(0.012, 0.04, u);
  inner += 0.07 * mask * (1.0 - bulb); inner -= 0.26 * mask * bulb * (1.0 - 0.8 * exp(-pow(e / 0.12, 2.0)));
  inner += 0.30 * blob(u, 0.205, 0.012) * exp(-pow(e / (0.06 + 0.10 * pulse), 2.0)) * (0.3 + 0.7 * pulse);
  inner -= 0.10 * mask * (blob(u, 0.058, 0.008) + blob(u, 0.103, 0.008) + blob(u, 0.158, 0.007));
  float mouth = blob(u, 0.003, 0.009 + 0.007 * pulse) * (1.0 - smoothstep(0.02 + 0.22 * pulse, 0.12 + 0.56 * pulse, e));
  inner -= mouth * (0.12 + 0.30 * pulse); inner += 0.05 * tailClear;
  float ring = smoothstep(0.86, 0.96, e) * (1.0 - smoothstep(0.985, 1.0, e)), I = mix(inner, 0.22, ring * 0.85);
  // light from the top left on a round body
  float nz = sqrt(max(0.0, 1.0 - v * v)); vec3 n = normalize(vec3(vn * v, nz + 0.02)), L = normalize(vec3(-0.45, -0.75, 0.62));
  float lit = max(dot(n, L), 0.0), shine = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 46.0);
  if (mode == 0) { o = vec4(scope(I, 0.045 * (1.0 - 0.7 * tailClear) * (1.0 - ring)), 1.0) * alpha * 0.95; return; }
  if (mode == 2) { // faint skin, and a gut that glows a little by itself, as real ones do
    vec3 c = vec3(0.065, 0.165, 0.21) * (0.35 + 0.65 * smoothstep(0.35, 1.0, e)) + vec3(0.20, 0.42, 0.46) * smoothstep(0.80, 0.97, e) * 0.75;
    c += gut * vec3(0.05, 0.09, 0.035) * (0.4 + 1.6 * gran * grains) + mask * vec3(0.015, 0.05, 0.06) * (1.0 + pulse); c = mix(c, vec3(0.0, 0.004, 0.008), min(1.0, mouth * (0.2 + 0.9 * pulse)));
    o = vec4(c * alpha, alpha * 0.9); return;
  }
  float k = clamp((inner - 0.30) / 0.56, 0.0, 1.0);
  vec3 c = mix(vec3(0.60, 0.40, 0.15), vec3(1.0, 0.965, 0.84), smoothstep(0.0, 0.95, k));
  c *= 0.70 + 0.44 * lit; c = mix(c, vec3(1.0, 0.72, 0.30), 0.30 * pow(e, 5.0)); c += shine * (0.55 + 0.35 * noise(vec2(u * 120.0, 3.0)));
  c = mix(c, vec3(0.25, 0.16, 0.06), 0.55 * smoothstep(0.93, 1.0, e));
  o = vec4(min(c, 1.0) * alpha * 0.97, alpha * 0.97);
}`;

/** How far open the mouth is, 0 to 1, at a point in the throat's pumping cycle. Food is only eaten while this is up; the shader's `pulse` is the same curve. */
export const gape = (phase) => { const p = phase - Math.floor(phase); return Math.min(1, Math.exp(-(((p - 0.12) / 0.07) ** 2)) + 0.35 * Math.exp(-(((p - 0.28) / 0.14) ** 2))); };

class Glass {
  constructor() {
    this.quality = 1;
    this.canvas = document.createElement('canvas');
    const gl = this.gl = this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, powerPreference: 'low-power' });
    if (!gl) throw new Error('no WebGL2');
    this.plate = this.program(PLATE_FS); this.body = this.program(BODY_FS);
    this.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    [2, 2, 2].forEach((n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 24, i * 8); });
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  program(fs) {
    const gl = this.gl, p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]]) {
      const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x);
      if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x);
    }
    ['p', 'uvv', 'nrm'].forEach((n, i) => gl.bindAttribLocation(p, i, n)); gl.linkProgram(p);
    const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
    return { p, u };
  }
  /** The soft, out of focus plate. Half resolution is plenty and costs a quarter. */
  paintPlate(e, mode) {
    const { gl } = this, { u, p } = this.plate, k = 0.5 * e.d * this.quality, W = Math.max(1, Math.round(e.W * k)), H = Math.max(1, Math.round(e.H * k));
    this.open(W, H); gl.useProgram(p);
    gl.uniform2f(u.res, e.W, e.H); gl.uniform2f(u.mid, e.mid.x, e.mid.y); gl.uniform2f(u.cam, e.cam.x, e.cam.y); gl.uniform2f(u.spin, e.spin[0], e.spin[1]);
    gl.uniform1f(u.scale, e.scale); gl.uniform1f(u.time, e.frame.simMs / 1000); gl.uniform1i(u.mode, mode); gl.uniform4f(u.food, e.food.x, e.food.y, e.food.on ? 1 : 0, e.food.left); gl.uniform1i(u.uneaten, 0); this.meal(e.food);
    this.put([0, 0, 0, 0, 0, 0, e.W, 0, 0, 0, 0, 0, 0, e.H, 0, 0, 0, 0, e.W, e.H, 0, 0, 0, 0]);
    this.copy(e, W, H, [0, 0, e.W, e.H]);
  }
  /** Sends the eaten path to the plate shader, only when it changed. */
  meal(f) {
    const { gl } = this; if (!this.food) { this.food = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.food); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); this.rev = -1; }
    if (this.rev === f.rev) return; this.rev = f.rev; gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, f.side, f.side, 0, gl.RED, gl.UNSIGNED_BYTE, f.mask);
  }
  /** The body, drawn only in the rectangle it fills. */
  paintBody(e, mode, shadow) {
    const { gl } = this, { u, p } = this.body, skin = this.strip(e, 1), pad = shadow ? 46 : 6;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < skin.length; i += 6) { x0 = Math.min(x0, skin[i]); x1 = Math.max(x1, skin[i]); y0 = Math.min(y0, skin[i + 1]); y1 = Math.max(y1, skin[i + 1]); }
    x0 = Math.max(0, Math.floor(x0 - pad)); y0 = Math.max(0, Math.floor(y0 - pad)); x1 = Math.min(e.W, Math.ceil(x1 + pad)); y1 = Math.min(e.H, Math.ceil(y1 + pad));
    const w = x1 - x0, h = y1 - y0, k = e.d * this.quality, W = Math.round(w * k), H = Math.round(h * k); if (w < 2 || h < 2) return;
    this.open(W, H); gl.useProgram(p);
    gl.uniform2f(u.res, w, h); gl.uniform1f(u.time, e.frame.simMs / 1000); gl.uniform1f(u.pump, e.frame.aux[2]);
    const move = (a, dx, dy) => { for (let i = 0; i < a.length; i += 6) { a[i] += dx; a[i + 1] += dy; } return a; };
    if (shadow) { gl.uniform1i(u.mode, 3); this.put(move(this.strip(e, 2.1), 9 - x0, 15 - y0)); }
    gl.uniform1i(u.mode, mode); this.put(move(skin, -x0, -y0));
    this.copy(e, W, H, [x0, y0, w, h]);
  }
  open(W, H) {
    const { gl, canvas: c } = this; if (c.width < W) c.width = W; if (c.height < H) c.height = H;
    gl.viewport(0, c.height - H, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  }
  put(a) { const { gl } = this; gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(a), gl.DYNAMIC_DRAW); gl.drawArrays(gl.TRIANGLE_STRIP, 0, a.length / 6); }
  copy(e, W, H, [x, y, w, h]) { e.ctx.drawImage(this.canvas, 0, 0, W, H, x, y, w, h); }
  strip(e, wide) {
    const a = [], open = gape(e.frame.aux[2]);
    for (let k = 0; k <= 150; k++) {
      const u = k < 14 ? 0.03 * (k / 14) ** 2 : 0.03 + 0.97 * (k - 14) / 136, fat = wide * (1 + 0.30 * open * Math.exp(-((u / 0.012) ** 2))), l = place(e, u, fat), r = place(e, u, -fat);
      const dx = l[0] - r[0], dy = l[1] - r[1], n = Math.hypot(dx, dy) || 1;
      a.push(l[0], l[1], u, 1, dx / n, dy / n, r[0], r[1], u, -1, dx / n, dy / n);
    }
    return a;
  }
}
let glass = null;
const gl = () => (glass ||= new Glass());

/* ---------- the looks ---------- */
const green = () => dot([[0, 'rgba(235,255,225,1)'], [0.16, 'rgba(150,255,140,.95)'], [0.42, 'rgba(70,235,110,.34)'], [1, 'rgba(40,210,100,0)']]);
const ember = () => dot([[0, 'rgba(255,244,200,1)'], [0.2, 'rgba(255,92,40,.95)'], [0.46, 'rgba(232,38,20,.42)'], [1, 'rgba(220,30,10,0)']]);
const tint = (r, g, b) => dot([[0, 'rgba(255,255,255,1)'], [0.13, `rgba(${r},${g},${b},1)`], [0.38, `rgba(${r},${g},${b},.3)`], [1, `rgba(${r},${g},${b},0)`]]);
const kept = {}; const keep = (k, f) => (kept[k] ||= f());

/** 1. A microscope photo: the full worm page's own view, with active cells glowing green on top. */
function photo(e) {
  const { ctx } = e; gl().paintPlate(e, 0); gl().paintBody(e, 0);
  const spot = cells(e), r = e.scale * 0.011, img = keep('green', green);
  ctx.globalCompositeOperation = 'lighter';
  spot.forEach((s, i) => { const up = jump(e, i), a = e.frame.act[i]; const k = room(e, i); stamp(ctx, img, s, r * (0.6 + 1.7 * up) * (0.45 + 0.55 * k), Math.min(1, (0.10 + 0.25 * a + up) * (0.35 + 0.65 * k)) * e.shine); });
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  return spot;
}
/** 2. The same body, loose on the page: no plate, a soft shadow, and cells that light up like embers. */
function real(e) {
  const { ctx } = e, spot = cells(e);
  if (e.food.on) { ctx.fillStyle = '#ffd23f'; ctx.globalAlpha = fade(e); for (const c of e.food.crumbs) { const [x, y] = e.toScreen(c.x, c.y); ctx.beginPath(); ctx.arc(x, y, e.scale * (0.008 + 0.006 * rnd(c.k, 8)), 0, 7); ctx.fill(); } ctx.globalAlpha = 1; }
  gl().paintBody(e, 1, true);
  const r = e.scale * 0.013, img = keep('ember', ember);
  spot.forEach((p, i) => {
    const up = jump(e, i); ctx.globalAlpha = (0.2 + 0.45 * e.frame.act[i]) * (0.4 + 0.6 * room(e, i)) * e.shine; ctx.fillStyle = '#7a2c10'; ctx.beginPath(); ctx.arc(p[0], p[1], Math.max(0.9, e.scale * 0.0019), 0, 7); ctx.fill();
    if (up > 0.04) stamp(ctx, img, p, r * (0.6 + 1.4 * up) * (0.5 + 0.5 * room(e, i)), Math.min(1, 0.2 + up) * e.shine);
  });
  ctx.globalAlpha = 1; return spot;
}
function lawn(e, rgb, a) {
  const { ctx } = e, [x, y] = e.toScreen(e.food.x, e.food.y), r = 0.34 * e.scale * (0.35 + 0.65 * e.food.left);
  ctx.fillStyle = `${rgb}${a * Math.min(1, e.food.left * 2)})`; ctx.beginPath();
  for (let k = 0; k < 90; k++) { const t = k / 45 * Math.PI, q = r * (1 + 0.05 * Math.sin(3 * t + 1) + 0.025 * Math.sin(7 * t)); ctx.lineTo(x + q * Math.cos(t + e.angle), y + q * Math.sin(t + e.angle)); }
  ctx.closePath(); ctx.fill();
}
/** 3. Lights out: every neuron glows, coloured by its job, and sparks run along its real connections when it jumps. */
const sparks = [], resting = new Float32Array(302); let sparkMs = 0;
function glow(e, flare = () => 0) {
  const { ctx } = e, now = e.frame.simMs, dt = Math.min(100, Math.max(0, now - sparkMs)); sparkMs = now;
  gl().paintPlate(e, 2); gl().paintBody(e, 2);
  const spot = cells(e), img = keep('jobs', () => [tint(84, 214, 255), tint(255, 205, 64), tint(255, 92, 150)]), rgb = ['120,222,255', '255,214,96', '255,128,176'];
  ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
  for (let i = 0; i < 302; i++) {
    resting[i] -= dt; if (jump(e, i) > 0.45 && resting[i] <= 0 && sparks.length < 90) { resting[i] = 900 + 500 * Math.random(); for (const j of TO[i]) sparks.push({ i, j, t: 0 }); }
  }
  for (let k = sparks.length - 1; k >= 0; k--) {
    const s = sparks[k]; s.t += dt / 520; if (s.t >= 1.25) { sparks.splice(k, 1); continue; }
    const { u, v } = e.brain, at = (t) => place(e, u[s.i] + (u[s.j] - u[s.i]) * t, (v[s.i] + (v[s.j] - v[s.i]) * t) * 0.9), c = rgb[JOB[s.i]], head = Math.min(1, s.t), tail = Math.max(0, s.t - 0.3);
    ctx.lineWidth = Math.max(1, e.scale * 0.0018);
    for (let q = 0; q < 6; q++) { const a = tail + (head - tail) * q / 6, b = tail + (head - tail) * (q + 1) / 6; ctx.strokeStyle = `rgba(${c},${0.10 + 0.6 * (q + 1) / 6})`; ctx.beginPath(); ctx.moveTo(...at(a)); ctx.lineTo(...at(b)); ctx.stroke(); }
  }
  const r = e.scale * 0.0105;
  spot.forEach((s, i) => { const up = Math.max(jump(e, i), flare(s)), a = e.frame.act[i]; const k = room(e, i); stamp(ctx, img[JOB[i]], s, r * (0.75 + 0.35 * a + 1.6 * up) * (0.42 + 0.58 * k), Math.min(1, (0.26 + 0.45 * a + 0.8 * up) * (0.4 + 0.6 * k))); });
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  return spot;
}
/** Leftovers fade long after the worm has wandered off. */
const fade = (e) => e.food.left;
/** 4. First grade pencil: wobbly lines redrawn five times a second, like a flipbook. */
const rnd = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
const soft = (x, s) => { const i = Math.floor(x), f = x - i, k = f * f * (3 - 2 * f); return rnd(i, s) * (1 - k) + rnd(i + 1, s) * k - 0.5; };
function lead(ctx) { // graphite skips over the grain of the paper
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), d = x.createImageData(128, 128);
  for (let i = 0; i < 128 * 128; i++) { d.data[4 * i] = 52; d.data[4 * i + 1] = 51; d.data[4 * i + 2] = 56; d.data[4 * i + 3] = rnd(i % 128, i >> 7) > 0.22 ? 175 + 80 * rnd(i, 3) : 60; }
  x.putImageData(d, 0, 0); return ctx.createPattern(c, 'repeat');
}
function pencil(e) {
  const { ctx } = e, flip = Math.floor(e.frame.simMs / 200) % 40, ink = keep('lead', () => lead(ctx)), S = e.scale, amp = Math.max(1.4, S * 0.0042);
  const line = (pts, seed, w, wob = amp) => { ctx.lineWidth = w; ctx.beginPath(); pts.forEach(([x, y], k) => ctx.lineTo(x + wob * 2 * soft(k * 0.33, seed + flip), y + wob * 2 * soft(k * 0.33 + 50, seed + flip))); ctx.stroke(); };
  ctx.strokeStyle = ink; ctx.fillStyle = ink; ctx.lineJoin = ctx.lineCap = 'round';
  if (e.food.on) { // food: green crayon crumbs that go one by one
    ctx.strokeStyle = `rgba(52,142,70,${0.75 * fade(e)})`;
    for (const c of e.food.crumbs) { const [x, y] = e.toScreen(c.x, c.y), r = S * (0.010 + 0.007 * rnd(c.k, 8)), pts = []; for (let k = 0; k < 9; k++) pts.push([x + r * Math.cos(k * 2.6 + c.k) * (0.5 + 0.5 * rnd(k, c.k)), y + r * Math.sin(k * 2.6 + c.k) * (0.5 + 0.5 * rnd(c.k, k))]); line(pts, c.k, 2, 0.8); }
    ctx.strokeStyle = ink;
  }
  if (e.track.length > 3) { ctx.save(); ctx.setLineDash([S * 0.012, S * 0.022]); ctx.globalAlpha = 0.45; line(e.track.map((t) => e.toScreen(...t)), 7, 1.8); ctx.restore(); }
  const L = [], R = [];
  for (let k = 0; k <= 60; k++) { const u = k < 8 ? 0.03 * (k / 8) ** 2 : 0.03 + 0.965 * (k - 8) / 52; L.push(place(e, u, 1.12)); R.push(place(e, u, -1.12)); }
  const shape = [...L, ...R.reverse()];
  ctx.fillStyle = '#fff'; ctx.beginPath(); shape.forEach((p) => ctx.lineTo(...p)); ctx.closePath(); ctx.fill();
  const zig = []; for (let k = 0; k <= 74; k++) zig.push(place(e, 0.27 + 0.55 * k / 74, (k % 2 ? 0.52 : -0.52) * (0.8 + 0.4 * rnd(k, 4))));
  ctx.globalAlpha = 0.30; line(zig, 30, 1.5, 1); ctx.globalAlpha = 1;
  shape.push(shape[0], shape[1]); line(shape, 1, 2.6); ctx.globalAlpha = 0.55; line(shape, 200, 1.5, amp * 1.2); ctx.globalAlpha = 1;
  const spot = cells(e);
  ctx.globalAlpha = 0.6; ctx.fillStyle = ink; spot.forEach((s) => { ctx.beginPath(); ctx.arc(s[0], s[1], Math.max(1.1, S * 0.002), 0, 7); ctx.fill(); }); ctx.globalAlpha = 1;
  spot.forEach((s, i) => { // a jump gets scribbled over in red
    const up = jump(e, i); if (up < 0.1) return; const r = S * (0.006 + 0.011 * up), pts = [];
    for (let k = 0; k < 15; k++) pts.push([s[0] + r * Math.cos(k * 2.5 + i) * (0.4 + 0.6 * rnd(k, i)), s[1] + r * Math.sin(k * 2.5 + i) * (0.4 + 0.6 * rnd(i, k))]);
    ctx.strokeStyle = `rgba(214,40,28,${0.35 + 0.55 * up})`; line(pts, i, 1.7, 1);
  });
  ctx.strokeStyle = ink; ctx.fillStyle = '#343338'; // the face every first grade creature gets
  for (const v of [0.42, -0.42]) { const p = place(e, 0.030, v); ctx.beginPath(); ctx.arc(p[0], p[1], Math.max(1.7, S * 0.0042), 0, 7); ctx.fill(); }
  line([-0.5, -0.25, 0, 0.25, 0.5].map((v) => place(e, 0.017 - 0.010 * (1 - 4 * v * v), v)), 62, 1.8, 0.5);
  const nose = place(e, 0.10, 0), b = place(e, 0.30, 0), away = Math.atan2(nose[1] - b[1], nose[0] - b[0]), side = Math.cos(away) >= 0 ? -1 : 1;
  const tip = [nose[0] + side * -8, nose[1] - S * 0.045], size = Math.max(20, S * 0.044), under = tip[1] - S * 0.115 < size + 14;
  const word = [Math.max(12, Math.min(e.W - size * 2.9, tip[0] + S * 0.05)), under ? nose[1] + S * 0.2 : tip[1] - S * 0.115];
  if (under) tip[1] = nose[1] + S * 0.05;
  ctx.font = `600 ${size}px "Shantell Sans",cursive`; ctx.fillText('brain', word[0], word[1]);
  const y = under ? -1 : 1;
  line([[word[0] + S * 0.02, under ? word[1] - size : word[1] + 8], [tip[0] + 12, tip[1] - y * S * 0.04], tip], 60, 2); line([[tip[0] + 2, tip[1] - y * 13], tip, [tip[0] + 14, tip[1] - y * 7]], 61, 2);
  return spot;
}
/** 5. The pencil worm comes alive: after a second or two the glow spreads out from its brain. flip() turns the lights back on. */
const WAIT_MS = 1800, WIPE_MS = 2000, EDGE = 14;
const lights = { t: 0, to: 0, waited: 0, touched: false, at: 0 }; // t: 0 pencil, 1 glow
function alive(e) {
  const { ctx, W, H } = e, now = performance.now(), dt = Math.min(100, now - lights.at); lights.at = now;
  if (!lights.touched && !e.calm && e.running && (lights.waited += dt) > WAIT_MS) { lights.touched = true; lights.to = 1; }
  if (lights.t !== lights.to) lights.t = e.calm ? lights.to : lights.to > lights.t ? Math.min(1, lights.t + dt / WIPE_MS) : Math.max(0, lights.t - dt / WIPE_MS);
  if (lights.t === 0) return pencil(e);
  const mid = lights.t < 1, [x, y] = place(e, 0.1, 0), ease = lights.t * lights.t * (1.6 - 0.6 * lights.t), r = 6 + ease * (Math.hypot(Math.max(x, W - x), Math.max(y, H - y)) + 30);
  if (mid) pencil(e);
  ctx.save(); ctx.beginPath(); ctx.rect(EDGE, EDGE, W - 2 * EDGE, H - 2 * EDGE); ctx.clip();
  if (mid) { ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.clip(); }
  const spot = glow(e, mid ? ([a, b]) => { const d = (r - Math.hypot(a - x, b - y)) / 70; return d > 0 ? Math.exp(-d * d) : 0; } : undefined);
  if (mid) { // the bright front of the wave
    const g = ctx.createRadialGradient(x, y, Math.max(0, r - 46), x, y, r);
    g.addColorStop(0, 'rgba(110,220,255,0)'); g.addColorStop(0.75, 'rgba(110,220,255,.16)'); g.addColorStop(1, 'rgba(225,250,255,.85)');
    ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  }
  ctx.restore(); return spot;
}
/** Lights out, or back on. */
export function flip() { lights.touched = true; lights.to = lights.to ? 0 : 1; }
export const LOOKS = {
  alive: { draw: alive, print: true, needsGL: true, fallback: 'pencil', live: true, get dark() { return lights.to === 1; }, get busy() { return lights.t !== lights.to; },
    get now() { return LOOKS[lights.t > 0.5 ? 'glow' : 'pencil']; }, get ink() { return this.now.ink; }, get hot() { return this.now.hot; }, get say() { return this.now.say; } },
  photo: { draw: photo, print: true, ink: '#0f1c22', hot: '#7dff8a', needsGL: true, say: 'Green cells just jumped.' },
  real: { draw: real, print: false, ink: '#13302b', hot: '#d42a1c', needsGL: true, say: 'Glowing red cells just jumped.' },
  glow: { draw: glow, print: true, ink: '#fff', hot: '#fff', needsGL: true, say: 'Blue cells sense, yellow ones decide, pink ones move muscles. Sparks follow its real connections, but their timing is for show.' },
  pencil: { draw: pencil, print: true, ink: '#343338', hot: '#d42a1c', needsGL: false, say: 'Red scribbles are cells that just jumped.' },
};
/** On a slow device the WebGL parts get coarser. Returns false once they are as coarse as they get. */
export function easier() { if (!glass || glass.quality <= 0.5) return false; glass.quality = Math.max(0.5, glass.quality * 0.75); return true; }
/** False if this device can't draw the look; the plain drawing is used instead. */
export function ready(look) { if (!look.needsGL) return true; try { gl(); return true; } catch { return false; } }
