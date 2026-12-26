import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { METRIC_INDEX } from '../metrics.js';

const WASM = new URL('../../target/wasm32-unknown-unknown/release/celegan_wasm.wasm', import.meta.url);
const SIMD = new URL('../../target/wasm-simd/wasm32-unknown-unknown/release/celegan_wasm.wasm', import.meta.url);

async function load(url) {
  assert.ok(existsSync(url), `build the wasm first (scripts/build.ps1): ${url.pathname}`);
  const { instance } = await WebAssembly.instantiate(readFileSync(url), {});
  return instance.exports;
}
const f32 = (x, ptr, n) => new Float32Array(x.memory.buffer, ptr, n);

test('exports the documented C ABI', async () => {
  const x = await load(WASM);
  for (const name of ['init', 'step_ms', 'v_ptr', 'body_ptr', 'curv_ptr', 'metrics_ptr', 'poke', 'ablate',
    'set_food', 'set_noise', 'set_dt', 'steps_done', 'set_param', 'get_param', 'sim_ms']) {
    assert.equal(typeof x[name], 'function', name);
  }
});

test('step_ms is bounded by max_steps and produces a finite living worm', async () => {
  const x = await load(WASM);
  x.init(1);
  assert.equal(x.step_ms(1000, 50), 50, 'capped by max_steps');
  assert.equal(x.step_ms(10, 1_000_000), 40, '10 ms at the default 0.25 ms step = 40 steps');
  assert.equal(x.step_ms(NaN, 100), 0);
  assert.equal(x.step_ms(-5, 100), 0);
  for (let i = 0; i < 300; i++) x.step_ms(100, 1_000_000); // 30 s
  const v = f32(x, x.v_ptr(), 302);
  assert.ok(v.every((a) => Number.isFinite(a) && a > -120 && a < 40));
  const body = f32(x, x.body_ptr(), 48);
  assert.ok(body.every(Number.isFinite));
  const m = f32(x, x.metrics_ptr(), 21);
  assert.ok(Math.abs(m[METRIC_INDEX.body_length] - 1) < 0.03, `length ${m[METRIC_INDEX.body_length]}`);
  assert.ok(m[METRIC_INDEX.path_length_bl] > 0.5, 'worm has moved');
  assert.ok(x.steps_done() > 100_000 && x.sim_ms() > 29_000);
});

test('same seed gives identical state, different seeds differ', async () => {
  const run = async (seed) => {
    const x = await load(WASM);
    x.init(seed);
    x.step_ms(2000, 1_000_000);
    return Array.from(f32(x, x.v_ptr(), 302));
  };
  const a = await run(7), b = await run(7), c = await run(8);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test('memory never grows while stepping, and all output views stay valid', async () => {
  const x = await load(WASM);
  x.init(2);
  x.step_ms(100, 1_000_000);
  const size = x.memory.buffer.byteLength;
  for (let i = 0; i < 200; i++) x.step_ms(100, 1_000_000);
  assert.equal(x.memory.buffer.byteLength, size, 'linear memory grew during stepping');
});

test('set_param and get_param round-trip and ignore junk', async () => {
  const x = await load(WASM);
  x.init(1);
  x.set_param(2, 0.5);
  assert.ok(Math.abs(x.get_param(2) - 0.5) < 1e-6);
  x.set_param(2, NaN);
  assert.ok(Math.abs(x.get_param(2) - 0.5) < 1e-6);
  x.set_param(99, 1);
  assert.ok(Number.isNaN(x.get_param(99)));
  x.ablate(99999, 1);
  x.step_ms(100, 1_000_000); // must not trap
});

test('calls before init are harmless', async () => {
  const x = await load(WASM);
  assert.equal(x.step_ms(100, 100), 0);
  x.poke(0);
  x.set_food(1, 1, 1);
  assert.equal(x.steps_done(), 0);
});

test('SIMD build, when present, matches the scalar build closely', async (t) => {
  if (!existsSync(SIMD)) return t.skip('simd build not present yet');
  const run = async (u) => {
    const x = await load(u);
    x.init(3);
    x.step_ms(1000, 1_000_000);
    return Array.from(f32(x, x.v_ptr(), 302));
  };
  const a = await run(WASM), b = await run(SIMD);
  const worst = Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  assert.ok(worst < 1.0, `max |dV| between builds ${worst} mV after 1 s`);
});

for (const [label, url] of [['scalar', WASM], ['simd', SIMD]]) {
  test(`${label} build crawls forward for seeds 1-2 (gait 0.3-1.2 Hz, forward wave, moving)`, async (t) => {
    if (!existsSync(url)) return t.skip(`${label} build not present`);
    const rows = [];
    for (const seed of [1, 2]) {
      const x = await load(url);
      x.init(seed);
      for (let i = 0; i < 50; i++) x.step_ms(1000, 1_000_000); // 50 s
      const m = f32(x, x.metrics_ptr(), 21);
      rows.push({ seed, hz: m[METRIC_INDEX.gait_hz], speed: m[METRIC_INDEX.speed_bl_s], dir: m[METRIC_INDEX.wave_dir], path: m[METRIC_INDEX.path_length_bl] });
    }
    const bad = rows.filter((r) => !(r.hz > 0.3 && r.hz < 1.2 && r.dir === 1 && r.speed > 0.08));
    assert.equal(bad.length, 0, `seeds not crawling: ${JSON.stringify(bad)} (all: ${JSON.stringify(rows)})`);
  });
}

test('ablate(i, on) clamps a neuron to rest and can be undone', async () => {
  const meta = JSON.parse(readFileSync(new URL('../../core/data/meta.json', import.meta.url), 'utf8'));
  const avb = meta.names.indexOf('AVBL');
  const x = await load(WASM);
  x.init(1);
  x.step_ms(2000, 1_000_000);
  const v = () => f32(x, x.v_ptr(), 302)[avb];
  const before = v();
  x.ablate(avb, 1);
  x.step_ms(500, 1_000_000);
  const clamped = v();
  assert.ok(Math.abs(clamped - -60) < 0.5, `ablated AVBL should sit at rest, got ${clamped} (was ${before})`);
  x.ablate(avb, 0);
  x.step_ms(3000, 1_000_000);
  assert.ok(Math.abs(v() - clamped) > 1, `restored AVBL should leave rest, got ${v()}`);
});
