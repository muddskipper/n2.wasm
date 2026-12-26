// Write the simulated worm's midline for tools/worm_measure.mjs.
//   node tools/sim_midline.mjs sim.wasm out.csv [--seed 1] [--seconds 60] [--deciding] [--smooth]
import { readFileSync, writeFileSync } from 'node:fs';

export async function simMidline(wasm, { seed = 1, seconds = 60, deciding = false, smooth = false, fps = 30, setup } = {}) {
  const x = (await WebAssembly.instantiate(readFileSync(wasm), {})).instance.exports, rows = [];
  x.init(seed); if (smooth) x.set_glide(1); setup?.(x); x.step_ms(8000, 1e9); if (deciding) x.set_deciding(1);
  for (let i = 0; i < seconds * fps; i++) {
    const b = new Float32Array(x.memory.buffer, x.body_ptr(), 48);
    rows.push({ t: x.sim_ms() / 1000 - 8, x: [...b.subarray(0, 24)], y: [...b.subarray(24)] });
    x.step_ms(((i + 1) * 1000) / fps + 8000 - x.sim_ms(), 1e9);
  }
  return rows;
}

if (process.argv[1]?.endsWith('sim_midline.mjs')) {
  const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf(k); return i < 0 ? d : Number(a[i + 1]); };
  if (a.length < 2) { console.error('usage: node tools/sim_midline.mjs sim.wasm out.csv [--seed 1] [--seconds 60] [--deciding] [--smooth]'); process.exit(1); }
  const rows = await simMidline(a[0], { seed: opt('--seed', 1), seconds: opt('--seconds', 60), deciding: a.includes('--deciding'), smooth: a.includes('--smooth') });
  writeFileSync(a[1], rows.map((r) => [r.t.toFixed(4), ...r.x.map((v) => v.toFixed(5)), ...r.y.map((v) => v.toFixed(5))].join()).join('\n') + '\n');
}
