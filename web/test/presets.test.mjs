import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { PARAM_IDS, PARAM_RANGES, PRESETS, presetValues, METRIC_INDEX } from '../metrics.js';

const WASM = new URL('../../target/wasm32-unknown-unknown/release/celegan_wasm.wasm', import.meta.url);

test('every preset only touches known parameters and stays inside their slider ranges', () => {
  const base = Object.fromEntries(PARAM_IDS.map((id) => [id, Math.sqrt(PARAM_RANGES[id][0] * PARAM_RANGES[id][1])]));
  for (const [name, p] of Object.entries(PRESETS)) {
    assert.ok(p.label && p.blurb.length > 10, name);
    for (const id of Object.keys(p.scale)) assert.ok(PARAM_IDS.includes(id), `${name}: unknown ${id}`);
    const v = presetValues(name, base);
    for (const id of PARAM_IDS) {
      assert.ok(v[id] >= PARAM_RANGES[id][0] && v[id] <= PARAM_RANGES[id][1], `${name}.${id} = ${v[id]}`);
    }
  }
  const b = presetValues('baseline', base);
  PARAM_IDS.forEach((id) => assert.equal(b[id], base[id]));
});

test('presets are ordered by energy: exhausted < baseline < excited in crawling speed', async () => {
  assert.ok(existsSync(WASM), 'build the wasm first (scripts/build.ps1)');
  const { instance } = await WebAssembly.instantiate(readFileSync(WASM), {});
  const x = instance.exports;
  const speed = (name) => {
    x.init(1);
    const base = Object.fromEntries(PARAM_IDS.map((id, i) => [id, x.get_param(i)]));
    const v = presetValues(name, base);
    PARAM_IDS.forEach((id, i) => x.set_param(i, v[id]));
    for (let i = 0; i < 400; i++) x.step_ms(100, 1_000_000); // 40 s
    const m = new Float32Array(x.memory.buffer, x.metrics_ptr(), 21);
    assert.ok(Number.isFinite(m[METRIC_INDEX.speed_bl_s]), name);
    return m[METRIC_INDEX.path_length_bl] / 40;
  };
  const [ex, ba, en] = ['exhausted', 'baseline', 'excited'].map(speed);
  assert.ok(ex < ba && ba < en, `path speeds ${ex.toFixed(3)} < ${ba.toFixed(3)} < ${en.toFixed(3)}`);
});
