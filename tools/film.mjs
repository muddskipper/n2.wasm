// Draw what worms do: path (red = AVA on, light blue = after a head touch at 40 s), postures every 0.4 s, bend along the body.
// node tools/film.mjs out.html "label=params.json[,head_wave,trim]" ...   (needs cargo build -p bench --release)
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
const [out, ...specs] = process.argv.slice(2);
const arms = specs.map((s) => { const [label, rest] = s.split('='); const [file, head = '0.8', trim = '0'] = rest.split(','); return { label, file, head, trim }; });
const bench = new URL('../target/release/bench.exe', import.meta.url).pathname.slice(1);
const runs = await Promise.all(arms.map((a) => promisify(execFile)(decodeURI(bench), ['film', a.file, a.head, a.trim], { maxBuffer: 1e8 }).then((r) => r.stdout)));
let html = '<body style="margin:6px;font:13px sans-serif;background:#fff">';
arms.forEach((a, n) => {
  const R = runs[n].trim().split('\n').map((l) => l.trim().split(' ').map(Number));
  const A = R.map((r) => r[0] > 0.5), bx = R.map((r) => r.slice(1, 25)), by = R.map((r) => r.slice(25, 49)), K = R.map((r) => r.slice(49));
  const m = (q) => q.reduce((s, c) => s + c) / 24, xs = bx.map(m), ys = by.map(m), sc = Math.min(28, 150 / Math.max(1, Math.max(...ys) - Math.min(...ys)), 380 / Math.max(1, Math.max(...xs) - Math.min(...xs)));
  const ox = (Math.min(...xs) + Math.max(...xs)) / 2, oy = (Math.min(...ys) + Math.max(...ys)) / 2, X = (v) => 200 + (v - ox) * sc, Y = (v) => 82 - (v - oy) * sc;
  html += `<b>${a.label}</b>: ${Math.hypot(xs[399] - xs[0], ys[399] - ys[0]).toFixed(1)} BL in 40 s before the touch, AVA on ${(A.slice(0, 400).filter(Boolean).length / 10).toFixed(1)} s before, ${(A.slice(400).filter(Boolean).length / 10).toFixed(1)} s after<br><svg width=1340 height=165 style="border:1px solid #ccc">`;
  for (let i = 1; i < 600; i++) html += `<line x1=${X(xs[i - 1])} y1=${Y(ys[i - 1])} x2=${X(xs[i])} y2=${Y(ys[i])} stroke="${A[i] ? 'red' : i > 400 ? '#4ae' : '#246'}" stroke-width=1.5 />`;
  for (let j = 0; j < 16; j++) { const i = 200 + j * 4, cx = 440 + (j % 8) * 58, cy = 42 + Math.floor(j / 8) * 80; html += `<polyline fill=none stroke=#000 stroke-width=3 points="${bx[i].map((v, k) => (cx + (v - xs[i]) * 55) + ',' + (cy - (by[i][k] - ys[i]) * 55)).join(' ')}"/><circle cx=${cx + (bx[i][0] - xs[i]) * 55} cy=${cy - (by[i][0] - ys[i]) * 55} r=4 fill=red />`; }
  for (let i = 0; i < 400; i++) for (let k = 0; k < 24; k++) { const v = Math.max(-1, Math.min(1, K[200 + i][k] / 9)); html += `<rect x=${925 + i} y=${8 + k * 6} width=1 height=6 fill="rgb(${v > 0 ? 255 : 255 * (1 + v)},${255 * (1 - Math.abs(v))},${v < 0 ? 255 : 255 * (1 - v)})"/>`; }
  html += '</svg><br>';
});
writeFileSync(out, html);
