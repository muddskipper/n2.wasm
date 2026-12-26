// Raw wasm throughput in Node (same V8 engine as Chrome, one thread).
// Usage: node tools/wasm_bench.mjs [seconds]   (needs both wasm builds; see scripts/build.ps1)
import { readFileSync } from 'node:fs';

const secs = Number(process.argv.find((a) => /^\d+(\.\d+)?$/.test(a))) || 3;
const useDist = process.argv.includes('--dist'); // the wasm-opt'ed artifacts the site actually ships
const builds = useDist
  ? { scalar: '../dist/celegan_scalar.wasm', simd: '../dist/celegan_simd.wasm' }
  : {
      scalar: '../target/wasm32-unknown-unknown/release/celegan_wasm.wasm',
      simd: '../target/wasm-simd/wasm32-unknown-unknown/release/celegan_wasm.wasm',
    };
const rows = [];
for (const [name, rel] of Object.entries(builds)) {
  for (const fast of [0, 1]) {
    const { instance } = await WebAssembly.instantiate(readFileSync(new URL(rel, import.meta.url)), {});
    const x = instance.exports;
    x.init(1);
    x.set_fast_math(fast);
    x.step_ms(2000, 1e9); // warm up
    const t0 = performance.now();
    let steps = 0;
    while (performance.now() - t0 < secs * 1000) steps += x.step_ms(100, 1e9);
    const sps = (steps / (performance.now() - t0)) * 1000;
    rows.push({ build: name, math: fast ? 'fast' : 'exact', stepsPerSec: Math.round(sps), maxTimescale: +(sps / 1e4).toFixed(1) });
  }
}
console.table(rows);
