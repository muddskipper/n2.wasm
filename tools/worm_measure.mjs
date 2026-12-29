// How a worm moves, from its midline over time. The same measures for the simulated worm and for tracked real ones.
//   node tools/worm_measure.mjs midline.csv [--fps 30] [--tail-first] [--smooth 0.15] [--series out.csv]
// Input: one frame per line, `t,x1..xn,y1..yn` (t in seconds; any n >= 8; any length unit; head first).
//   With --fps the time column is ignored. Lines starting with # are skipped; frames with blanks or NaN count as gaps.
// `steadyForward` covers only 6 s windows of uninterrupted forward crawling: [quarter, median, three quarters] of the windows.
// Everything is in body lengths (BL) and seconds. Curvature is in 1/BL. The worm's own median length is 1 BL.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const PTS = 49, HOP = 1 / 30; // points along the body, seconds between resampled frames
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((v) => (v - m) ** 2))); };
export const quantile = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };

/** Equally spaced points along one midline: Float64Array [x0,y0,x1,y1..], and its length. */
function resample(xs, ys) {
  const n = xs.length, d = [0];
  for (let i = 1; i < n; i++) d.push(d[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]));
  const out = new Float64Array(PTS * 2);
  for (let k = 0, i = 0; k < PTS; k++) {
    const s = (d[n - 1] * k) / (PTS - 1);
    while (i < n - 2 && d[i + 1] < s) i++;
    const f = (s - d[i]) / (d[i + 1] - d[i] || 1);
    out[2 * k] = xs[i] + f * (xs[i + 1] - xs[i]);
    out[2 * k + 1] = ys[i] + f * (ys[i + 1] - ys[i]);
  }
  return { p: out, len: d[n - 1] };
}

function gaussian(rows, sigmaFrames) {
  if (!(sigmaFrames > 0)) return rows;
  const r = Math.ceil(3 * sigmaFrames), w = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / sigmaFrames) ** 2));
  return rows.map((row, i) => {
    const o = new Float64Array(row.length); let s = 0;
    for (let j = -r; j <= r; j++) { const q = rows[i + j]; if (!q) continue; s += w[j + r]; for (let c = 0; c < o.length; c++) o[c] += w[j + r] * q[c]; }
    return o.map((v) => v / s);
  });
}

/** Split into stretches without gaps, each on an even time grid. frames: [{t, x:[], y:[]}] */
function stretches(frames, smoothS) {
  const good = frames.map((f) => (f.x.length >= 8 && f.x.every(Number.isFinite) && f.y.every(Number.isFinite) ? { t: f.t, ...resample(f.x, f.y) } : null));
  const L = quantile(good.filter(Boolean).map((g) => g.len), 0.5), runs = [];
  let cur = [];
  const dts = frames.slice(1).map((f, i) => f.t - frames[i].t), maxGap = Math.max(3 * quantile(dts, 0.5), 0.3) + 1e-9; // shorter gaps are bridged
  for (const g of good) {
    if (!g) continue;
    if (cur.length && g.t - cur.at(-1).t > maxGap) { runs.push(cur); cur = []; }
    cur.push(g);
  }
  if (cur.length) runs.push(cur);
  return { L, runs: runs.filter((r) => r.at(-1).t - r[0].t >= 2).map((r) => {
    const n = Math.floor((r.at(-1).t - r[0].t) / HOP) + 1, rows = [];
    for (let i = 0, j = 0; i < n; i++) {
      const t = r[0].t + i * HOP;
      while (j < r.length - 2 && r[j + 1].t < t) j++;
      const f = (t - r[j].t) / (r[j + 1].t - r[j].t || 1);
      rows.push(r[j].p.map((v, c) => (v + f * (r[j + 1].p[c] - v)) / L));
    }
    return { t0: r[0].t, rows: gaussian(rows, smoothS / HOP) };
  }) };
}

/** Per-frame series of one stretch. */
function series(rows) {
  const n = rows.length, o = { speed: [], centre: [], angle: [], curv: [], width: [], heading: [] };
  for (let i = 0; i < n; i++) {
    const p = rows[i], a = rows[Math.max(0, i - 1)], b = rows[Math.min(n - 1, i + 1)], dt = (Math.min(n - 1, i + 1) - Math.max(0, i - 1)) * HOP;
    const th = [];
    for (let k = 0; k < PTS - 1; k++) { let v = Math.atan2(p[2 * k + 3] - p[2 * k + 1], p[2 * k + 2] - p[2 * k]); if (k) v = th[k - 1] + wrap(v - th[k - 1]); th.push(v); }
    // speed along the body: each point's velocity along its own tangent, + toward the head
    let v = 0, cx = 0, cy = 0;
    for (let k = 0; k < PTS; k++) {
      const q = th[Math.min(k, PTS - 2)];
      v -= ((b[2 * k] - a[2 * k]) * Math.cos(q) + (b[2 * k + 1] - a[2 * k + 1]) * Math.sin(q)) / dt / PTS;
      cx += p[2 * k] / PTS; cy += p[2 * k + 1] / PTS;
    }
    const m = mean(th), ds = 1 / (PTS - 1);
    o.speed.push(v); o.centre.push([cx, cy]); o.angle.push(th.map((q) => q - m)); o.heading.push(m + Math.PI);
    o.curv.push(Array.from({ length: PTS }, (_, k) => { const lo = Math.max(0, k - 3), hi = Math.min(PTS - 2, k + 2); return (th[hi] - th[lo]) / ((hi - lo) * ds); }));
    let lo = Infinity, hi = -Infinity; // width across the body's own mean direction
    for (let k = 0; k < PTS; k++) { const w = -(p[2 * k] - cx) * Math.sin(m) + (p[2 * k + 1] - cy) * Math.cos(m); lo = Math.min(lo, w); hi = Math.max(hi, w); }
    o.width.push(hi - lo);
  }
  for (let i = 1; i < n; i++) o.heading[i] = o.heading[i - 1] + wrap(o.heading[i] - o.heading[i - 1]);
  return o;
}

/** Bend frequency and wavelength in 10 s windows: spectral peak of the curvature, and how its phase changes along the body. */
function waves(curv) {
  const W = Math.round(10 / HOP), out = [];
  for (let s = 0; s + W <= curv.length; s += W / 2) {
    const coef = (f, k) => { let re = 0, im = 0, m = 0; for (let i = 0; i < W; i++) m += curv[s + i][k] / W; for (let i = 0; i < W; i++) { const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (W - 1)), a = 2 * Math.PI * f * i * HOP; re += h * (curv[s + i][k] - m) * Math.cos(a); im -= h * (curv[s + i][k] - m) * Math.sin(a); } return [re, im]; };
    let best = [0, 0], total = 0;
    for (let f = 0.05; f <= 2.5; f += 0.025) { let p = 0; for (const k of [12, 18, 24, 30, 36]) { const [a, b] = coef(f, k); p += a * a + b * b; } total += p; if (p > best[1]) best = [f, p]; }
    const ks = [], ph = [];
    for (let k = 10; k <= 38; k += 2) { const [a, b] = coef(best[0], k); let q = Math.atan2(b, a); if (ph.length) q = ph.at(-1) + wrap(q - ph.at(-1)); ks.push(k / (PTS - 1)); ph.push(q); }
    const mk = mean(ks), mp = mean(ph), slope = ks.reduce((a, k, i) => a + (k - mk) * (ph[i] - mp), 0) / ks.reduce((a, k) => a + (k - mk) ** 2, 0);
    out.push({ hz: best[0], wavelength: (2 * Math.PI) / Math.abs(slope), towardTail: slope < 0 });
  }
  return out;
}

/** Forward, paused and reversing stretches from the smoothed speed. */
function bouts(speed, still) {
  const s = gaussian(speed.map((v) => [v]), 0.5 / HOP).map((r) => r[0]), kind = s.map((v) => (v > still ? 'run' : v < -still ? 'reversal' : 'pause')), out = [];
  for (let i = 0, j = 0; i < kind.length; i = j) { while (j < kind.length && kind[j] === kind[i]) j++; out.push({ kind: kind[i], from: i, secs: (j - i) * HOP }); }
  return out.filter((b) => b.secs >= 0.5);
}

/** Changes of direction of the body axis of at least `min` degrees within 3 s, on headings averaged over 2 s. */
function turns(heading, min = 30) {
  const h = gaussian(heading.map((v) => [v]), 1 / HOP).map((r) => r[0]), W = Math.round(3 / HOP), out = [];
  for (let i = 0; i + W < h.length; i++) { const d = ((h[i + W] - h[i]) * 180) / Math.PI; if (Math.abs(d) < min) continue; const last = out.at(-1); if (last && i - last.at < W) { if (Math.abs(d) > Math.abs(last.deg)) Object.assign(last, { deg: d, at: i }); } else out.push({ at: i, deg: d }); }
  return out.map((t) => ({ t: +((t.at + W / 2) * HOP).toFixed(1), deg: Math.round(t.deg) }));
}

/** Steady forward crawling only: 6 s windows that never stop or back up. The gait itself, without the behavior on top. */
function gait(all, still) {
  const W = Math.round(6 / HOP), out = [];
  for (const s of all) {
    const calm = gaussian(s.speed.map((v) => [v]), 0.3 / HOP).map((r) => r[0]);
    for (let i = 0; i + W <= s.speed.length; i += W / 2) {
      if (Math.min(...calm.slice(i, i + W)) < still) continue;
      const v = s.speed.slice(i, i + W), m = quantile(v, 0.5), acc = v.slice(1).map((q, j) => (q - v[j]) / HOP), K = s.curv.slice(i, i + W), col = (k) => K.map((c) => c[k]);
      const front = col(12), rate = front.slice(1).map((q, j) => Math.abs(q - front[j]) / HOP), rms = Math.sqrt(mean(rate.map((q) => q * q)));
      let cross = 0; const mid = col(24), mm = mean(mid); let first = -1, last = -1; for (let j = 1; j < W; j++) if (mid[j - 1] < mm !== mid[j] < mm) { if (first < 0) first = j; else cross++; last = j; }
      // timing along the body: best delay between neighboring stations
      const lag = (a, b) => { let best = [-2, 0]; const A = col(a), B = col(b), D = Math.round(1.2 / HOP); for (let d = -5; d <= D; d++) { let xy = 0, xx = 0, yy = 0; for (let j = Math.max(0, -d); j < W - Math.max(0, d); j++) { xy += A[j] * B[j + d]; xx += A[j] ** 2; yy += B[j + d] ** 2; } const c = xy / Math.sqrt(xx * yy); if (c > best[0]) best = [c, d]; } return best[1] * HOP; };
      const hz = cross > 0 ? cross / 2 / ((last - first) * HOP) : NaN, total = lag(8, 16) + lag(16, 24) + lag(24, 32) + lag(32, 40);
      out.push({ speed: m, surge: (quantile(v, 0.9) - quantile(v, 0.1)) / m, accel: Math.sqrt(mean(acc.map((a) => a * a))), hz, wavelength: 32 / 48 / (total * hz), width: quantile(s.width.slice(i, i + W), 0.5), snap: quantile(rate, 0.97) / rms, curv: Array.from({ length: 9 }, (_, k) => sd(col(k * 6))) });
    }
  }
  if (!out.length) return { windows: 0 };
  const q = (k) => [0.25, 0.5, 0.75].map((p) => +quantile(out.map((o) => o[k]).filter(Number.isFinite), p).toFixed(3));
  return { windows: out.length, speed: q('speed'), surge: q('surge'), accel: q('accel'), hz: q('hz'), wavelength: q('wavelength'), width: q('width'), snap: q('snap'), curv: Array.from({ length: 9 }, (_, k) => +quantile(out.map((o) => o.curv[k]), 0.5).toFixed(2)) };
}

export function measure(frames, { smooth = 0.15, still = 0.03, basis = null } = {}) {
  const { L, runs } = stretches(frames, smooth), all = { speed: [], width: [], wave: [], bouts: [], turns: [], surge: [], accel: [] }, curv = Array.from({ length: PTS }, () => []), modes = [], keep = [];
  for (const { t0, rows } of runs) {
    const s = series(rows); keep.push({ t0, ...s });
    all.speed.push(...s.speed); all.width.push(...s.width); all.wave.push(...waves(s.curv)); all.bouts.push(...bouts(s.speed, still).map((b) => ({ ...b, t: +(t0 + b.from * HOP).toFixed(1) }))); all.turns.push(...turns(s.heading).map((t) => ({ ...t, t: +(t.t + t0).toFixed(1) })));
    for (let i = 1; i < s.speed.length; i++) all.accel.push((s.speed[i] - s.speed[i - 1]) / HOP);
    // surge: how much the speed swings inside each 4 s of movement (0 = steady glide)
    const W = Math.round(4 / HOP); for (let i = 0; i + W <= s.speed.length; i += W / 2) { const w = s.speed.slice(i, i + W), m = quantile(w, 0.5); if (Math.abs(m) > still) all.surge.push((quantile(w, 0.9) - quantile(w, 0.1)) / Math.abs(m)); }
    s.curv.forEach((c) => c.forEach((v, k) => curv[k].push(v)));
    if (basis) for (const a of s.angle) modes.push(basis.map((b) => b.reduce((acc, w, j) => acc + w * a[Math.round((j / (b.length - 1)) * (a.length - 1))], 0)));
  }
  const r = (v, d = 3) => +v.toFixed(d), dur = (k) => { const d = all.bouts.filter((b) => b.kind === k).map((b) => b.secs); return d.length ? { count: d.length, medianS: r(quantile(d, 0.5), 1), longestS: r(Math.max(...d), 1) } : { count: 0 }; };
  const summary = {
    seconds: r(keep.reduce((s, k) => s + k.speed.length * HOP, 0), 1), stretches: runs.length, bodyLengthInput: r(L, 4),
    speed: { median: r(quantile(all.speed, 0.5)), p10: r(quantile(all.speed, 0.1)), p90: r(quantile(all.speed, 0.9)) },
    surge: all.surge.length ? r(quantile(all.surge, 0.5), 2) : null, accelRms: r(Math.sqrt(mean(all.accel.map((a) => a * a)))),
    bendHz: all.wave.length ? r(quantile(all.wave.map((w) => w.hz), 0.5)) : null, wavelength: all.wave.length ? r(quantile(all.wave.map((w) => w.wavelength), 0.5), 2) : null, waveTowardTail: all.wave.length ? r(mean(all.wave.map((w) => +w.towardTail)), 2) : null,
    amplitudePeakToPeak: r(quantile(all.width, 0.5)),
    curvatureSd: Array.from({ length: 9 }, (_, i) => r(sd(curv[Math.round((i * (PTS - 1)) / 8)]), 2)), curvatureMean: Array.from({ length: 9 }, (_, i) => r(mean(curv[Math.round((i * (PTS - 1)) / 8)]), 2)),
    run: dur('run'), pause: dur('pause'), reversal: dur('reversal'), turns: all.turns,
  };
  summary.steadyForward = gait(keep, still);
  if (basis && modes.length) { summary.eigenwormSd = basis.map((_, m) => r(sd(modes.map((q) => q[m])), 2)); }
  return { summary, series: keep, hop: HOP };
}

export function parseMidline(text, { fps = 0, tailFirst = false } = {}) {
  return text.split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l, i) => {
    const v = l.split(',').map((c) => (c.trim() === '' ? NaN : Number(c))), n = (v.length - 1) / 2;
    if (!Number.isInteger(n)) throw new Error(`line ${i + 1}: expected t,x1..xn,y1..yn, got ${v.length} numbers`);
    const x = v.slice(1, 1 + n), y = v.slice(1 + n);
    return { t: fps ? i / fps : v[0], x: tailFirst ? x.reverse() : x, y: tailFirst ? y.reverse() : y };
  });
}

// The basis file is not included here (see docs/development.md): without it, only the eigenworm figures are left out.
const BASIS = new URL('../core/data/eigenworms.txt', import.meta.url);
export const loadBasis = () => (!existsSync(BASIS) ? null : readFileSync(BASIS, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.trim().split(/\s+/).map(Number)));

if (process.argv[1]?.endsWith('worm_measure.mjs')) {
  const a = process.argv.slice(2), opt = (k) => { const i = a.indexOf(k); return i < 0 ? null : a[i + 1]; };
  if (!a[0]) { console.error('usage: node tools/worm_measure.mjs midline.csv [--fps 30] [--tail-first] [--smooth 0.15] [--series out.csv]'); process.exit(1); }
  const m = measure(parseMidline(readFileSync(a[0], 'utf8'), { fps: Number(opt('--fps')) || 0, tailFirst: a.includes('--tail-first') }), { smooth: Number(opt('--smooth') ?? 0.15), basis: loadBasis() });
  if (opt('--series')) writeFileSync(opt('--series'), 't,speed,width,heading,' + Array.from({ length: 9 }, (_, i) => `curv${i}`).join() + '\n' + m.series.flatMap((s) => s.speed.map((v, i) => [(s.t0 + i * m.hop).toFixed(3), v.toFixed(4), s.width[i].toFixed(4), s.heading[i].toFixed(4), ...Array.from({ length: 9 }, (_, k) => s.curv[i][k * 6].toFixed(3))].join())).join('\n'));
  console.log(JSON.stringify(m.summary, null, 1));
}
