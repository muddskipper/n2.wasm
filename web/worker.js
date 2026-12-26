// Simulation worker: owns the wasm instance, steps it on request, returns small copied frames.
import { pickSteps } from './layout.js';
import { detectSimd, pickWasmUrl } from './loader.js';

let x = null;
let dtMs = 0.25; // user-chosen neural step; above 10x the step is raised to 0.5 ms (see tick)
let curDt = 0.25;
let stepsPerSec = 50_000; // measured; starts conservative
const SETTLE_MS = 8000;
const BUDGET_MS = 12; // max wall time spent computing per frame

async function instantiate(url) {
  try {
    // Fast path; needs the server to send application/wasm.
    return (await WebAssembly.instantiateStreaming(fetch(url), {})).instance;
  } catch {
    const buf = await (await fetch(url)).arrayBuffer();
    return (await WebAssembly.instantiate(buf, {})).instance;
  }
}

async function boot({ base, seed, search }) {
  const simd = detectSimd();
  const url = new URL(pickWasmUrl(simd, search), base).href;
  x = (await instantiate(url)).exports;
  x.init(seed >>> 0);
  if (new URLSearchParams(search).get('smooth') !== '0') x.set_glide(1); // the crawl fitted to real worms; ?smooth=0: as launched
  x.step_ms(SETTLE_MS, 1e9); // the worm starts as a stiff straight line: let its wave build up before anyone sees it
  if (new URLSearchParams(search).get('deciding') !== '0') x.set_deciding(1); // ?deciding=0: the plain crawl
  postMessage({ type: 'ready', simd: simd && !new URLSearchParams(search).has('scalar'), url });
  postFrame(0, 0, 0, 0);
}

function view(ptr, n) {
  // Rebuilt every call: wasm memory may have been replaced, which detaches old views.
  return new Float32Array(x.memory.buffer, ptr, n).slice();
}

function postFrame(steps, wanted, computeMs, wallGapMs) {
  const msg = {
    type: 'frame',
    v: view(x.v_ptr(), 302),
    body: view(x.body_ptr(), 48),
    curv: view(x.curv_ptr(), 24),
    metrics: view(x.metrics_ptr(), 21),
    muscle: view(x.muscle_ptr(), 48),
    aux: view(x.aux_ptr(), 4),
    act: view(x.act_ptr(), 302),
    behaviour: x.behaviour(),
    steps,
    wanted,
    computeMs,
    wallGapMs,
    stepsPerSec,
    stepsDone: x.steps_done(),
    simMs: x.sim_ms() - SETTLE_MS,
    dtMs,
  };
  postMessage(msg, [msg.v.buffer, msg.body.buffer, msg.curv.buffer, msg.metrics.buffer, msg.muscle.buffer, msg.aux.buffer, msg.act.buffer]);
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') return await boot(m);
    if (!x) return;
    switch (m.type) {
      case 'tick': {
        // behaviour is step-size invariant to <3% up to 0.5 ms (bench dtstudy), so fast-forward uses bigger steps
        const dt = m.timescale > 10 ? Math.max(dtMs, 0.5) : dtMs;
        if (dt !== curDt) { x.set_dt(dt); curDt = dt; }
        const wanted = Math.round((m.wallMs * m.timescale) / dt);
        const n = pickSteps(m.wallMs, m.timescale, dt, BUDGET_MS, stepsPerSec);
        const t0 = performance.now();
        const ran = n > 0 ? x.step_ms(n * dt, n) : 0;
        const ms = performance.now() - t0;
        if (ran >= 100 && ms > 0) stepsPerSec = 0.85 * stepsPerSec + 0.15 * ((ran / ms) * 1000);
        postFrame(ran, wanted, ms, m.wallMs);
        break;
      }
      case 'poke': x.poke(m.site); break;
      case 'stimulate': x.stimulate(m.index); break;
      case 'ablate': x.ablate(m.index, m.on ? 1 : 0); break;
      case 'food': x.set_food(m.x, m.y, m.on ? 1 : 0); break;
      case 'thermal': x.set_thermal(m.on ? 1 : 0, m.t0, m.gx, m.gy, m.tc); break;
      case 'fastmath': x.set_fast_math(m.on ? 1 : 0); break;
      case 'noise': x.set_noise(m.on ? 1 : 0); break;
      case 'dt': dtMs = Math.min(0.5, Math.max(0.02, m.dtMs)); curDt = dtMs; x.set_dt(dtMs); break;
      case 'param': x.set_param(m.id, m.value); break;
      case 'getparams': {
        const out = [];
        for (let i = 0; i < 10; i++) out.push(x.get_param(i));
        postMessage({ type: 'params', values: out });
        break;
      }
      case 'bench': {
        // Run flat out for `ms` of wall time; report raw throughput (used by the perf table / selftest).
        const t0 = performance.now();
        let steps = 0;
        while (performance.now() - t0 < m.ms) steps += x.step_ms(100, 1_000_000);
        const wall = performance.now() - t0;
        postMessage({ type: 'bench', steps, wallMs: wall, stepsPerSec: (steps / wall) * 1000 });
        break;
      }
    }
  } catch (err) {
    postMessage({ type: 'error', message: String(err && err.stack ? err.stack : err) });
  }
};
