// Debug metrics drawer: numbers plus live graphs, and live tuning sliders. Text updates at 10 Hz so
// the drawer itself stays cheap; hidden, it does no work at all.
import { METRIC_INDEX, RingBuffer, PARAM_IDS, PARAM_HELP, PRESETS, presetValues, sliderToParam, paramToSlider, formatMetric } from './metrics.js';

const GROUPS = [
  ['Performance', 'perf'],
  ['Gait and behaviour', 'gait'],
  ['Neural activity', 'neural'],
  ['Body and muscles', 'body'],
  ['Tunings', 'tune'],
];

function plot(canvas, data, lo, hi, color) {
  const ctx = canvas.getContext('2d');
  const w = (canvas.width = canvas.clientWidth * (devicePixelRatio > 1 ? 2 : 1));
  const h = (canvas.height = canvas.clientHeight * (devicePixelRatio > 1 ? 2 : 1));
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(120,150,190,.25)';
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();
  if (data.length < 2) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  data.forEach((v, i) => {
    const x = (i / (data.length - 1)) * w;
    const y = h - ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * h;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.stroke();
}

function bars(canvas, values, absMax) {
  const ctx = canvas.getContext('2d');
  const w = (canvas.width = canvas.clientWidth * (devicePixelRatio > 1 ? 2 : 1));
  const h = (canvas.height = canvas.clientHeight * (devicePixelRatio > 1 ? 2 : 1));
  ctx.clearRect(0, 0, w, h);
  const bw = w / values.length;
  values.forEach((v, i) => {
    const hh = (Math.min(absMax, Math.abs(v)) / absMax) * (h / 2);
    ctx.fillStyle = v >= 0 ? '#ff9f5a' : '#5ac8ff';
    ctx.fillRect(i * bw + 1, v >= 0 ? h / 2 - hh : h / 2, bw - 2, hh);
  });
}

export class Drawer {
  constructor(root, sim) {
    this.root = root;
    this.sim = sim;
    this.visible = false; // opened from the page or with D
    this.lastText = 0;
    this.mid = new RingBuffer(300);
    this.meanV = new RingBuffer(300);
    this.frameMs = new RingBuffer(240);
    this.wl = NaN; // smoothed wavelength (the raw estimate is noisy)
    this.rows = {};
    this.canvases = {};
    this.sliders = {};
    this.baseline = null; // the simulation's own parameter values, captured once it is running
    this.synced = false;
    this.#build();
  }

  #kv(group, defs) {
    const box = document.createElement('div');
    box.className = 'kv';
    for (const [key, label] of defs) {
      const a = document.createElement('span');
      a.textContent = label;
      const b = document.createElement('span');
      b.textContent = '-';
      box.append(a, b);
      this.rows[key] = b;
    }
    group.append(box);
  }

  #canvas(group, key) {
    const c = document.createElement('canvas');
    group.append(c);
    this.canvases[key] = c;
  }

  #build() {
    const body = {};
    for (const [title, id] of GROUPS) {
      const d = document.createElement('details');
      d.open = id !== 'tune';
      if (id === 'tune') d.className = 'dev';
      const s = document.createElement('summary');
      s.textContent = title;
      d.append(s);
      this.root.append(d);
      body[id] = d;
    }
    this.#kv(body.perf, [['fps', 'frames per second'], ['frame', 'frame time avg / p99 / max'], ['sps', 'neural steps per second'],
      ['ts', 'achieved speed (sim / wall)'], ['spf', 'steps per frame'], ['busy', 'worker busy'], ['simwall', 'sim time / wall time'], ['wasm', 'wasm build']]);
    this.#canvas(body.perf, 'frames');
    this.#kv(body.gait, [['gait_hz', 'gait frequency'], ['speed_bl_s', 'speed'], ['wavelength_bl', 'wavelength'], ['wave', 'wave direction'],
      ['heading_rad', 'heading'], ['state', 'state'], ['reversal_count', 'reversals']]);
    this.#canvas(body.gait, 'curv');
    this.#kv(body.neural, [['mean_v', 'mean voltage'], ['peak_v', 'peak voltage'], ['n_active', 'neurons above half-activation'], ['avab', 'AVA / AVB'],
      ['sensory_mean_v', 'sensory mean'], ['inter_mean_v', 'inter mean'], ['motor_mean_v', 'motor mean']]);
    this.#canvas(body.neural, 'meanv');
    this.#kv(body.body, [['peak_curvature', 'peak curvature'], ['body_length', 'body length'], ['path_length_bl', 'path length'],
      ['dist_to_food_bl', 'distance to food'], ['dorsal_drive', 'dorsal drive'], ['ventral_drive', 'ventral drive']]);
    this.#canvas(body.body, 'strip');
    const T = body.tune;
    const note = (text, cls = 'help') => {
      const p = document.createElement('p');
      p.className = cls;
      p.textContent = text;
      return p;
    };
    T.append(note('Change how the nervous system and body behave while it runs. Pick a preset, or move the sliders. Reset returns everything here to the tuned baseline.'));
    const presetRow = document.createElement('div');
    presetRow.className = 'presets';
    this.presetBtns = {};
    for (const [name, p] of Object.entries(PRESETS)) {
      const b = document.createElement('button');
      b.textContent = p.label;
      b.title = p.blurb;
      b.addEventListener('click', () => this.applyPreset(name));
      presetRow.append(b);
      this.presetBtns[name] = b;
    }
    T.append(presetRow);
    this.presetNote = note('', 'help');
    T.append(this.presetNote);
    for (const id of PARAM_IDS) {
      const row = document.createElement('div');
      row.className = 'slider';
      const label = document.createElement('span');
      label.textContent = id;
      label.title = PARAM_HELP[id] || '';
      const input = document.createElement('input');
      input.type = 'range';
      input.min = '0';
      input.max = '1';
      input.step = '0.001';
      const out = document.createElement('output');
      input.addEventListener('input', () => {
        const v = sliderToParam(id, Number(input.value));
        out.textContent = v.toPrecision(3);
        this.sim.send({ type: 'param', id: PARAM_IDS.indexOf(id), value: v });
        this.#markPreset(null);
      });
      row.append(label, input, out);
      T.append(row);
      if (PARAM_HELP[id]) T.append(note(PARAM_HELP[id]));
      this.sliders[id] = { input, out };
    }
    const dtRow = document.createElement('div');
    dtRow.className = 'slider';
    dtRow.innerHTML = '<span>neural step</span><select id="dtSel"><option value="0.05">0.05 ms</option><option value="0.1">0.1 ms</option><option value="0.25" selected>0.25 ms</option><option value="0.5">0.5 ms</option></select><span></span>';
    T.append(dtRow, note('Time between neuron updates. Smaller is more accurate but slower; 0.1 ms is what the worm was tuned at.'));
    const fmRow = document.createElement('div');
    fmRow.className = 'slider';
    fmRow.innerHTML = '<span>fast math</span><input type="checkbox" id="fastChk" checked><span></span>';
    T.append(fmRow, note('Quick polynomial exponential and sigmoid in the neuron update (about 15-20% more speed). They are accurate to about 1e-7, and the worm crawls at the same speed and gait either way. Untick to compare against the exact library math.'));
    this.dtSel = dtRow.querySelector('#dtSel');
    this.fastChk = fmRow.querySelector('#fastChk');
    this.dtSel.addEventListener('change', (e) => this.sim.send({ type: 'dt', dtMs: Number(e.target.value) }));
    this.fastChk.addEventListener('change', (e) => this.sim.send({ type: 'fastmath', on: e.target.checked }));
    const reset = document.createElement('button');
    reset.textContent = 'Reset tunings';
    reset.className = 'reset';
    reset.addEventListener('click', () => this.reset());
    T.append(reset);
  }

  #markPreset(name) {
    for (const [n, b] of Object.entries(this.presetBtns)) b.classList.toggle('on', n === name);
    this.presetNote.textContent = name ? PRESETS[name].blurb : '';
  }

  /** Set every slider (and the simulation) to a preset: baseline x the preset's multipliers. */
  applyPreset(name) {
    if (!this.baseline) return;
    const v = presetValues(name, this.baseline);
    PARAM_IDS.forEach((id, i) => {
      this.sliders[id].input.value = String(Math.min(1, Math.max(0, paramToSlider(id, v[id]))));
      this.sliders[id].out.textContent = v[id].toPrecision(3);
      this.sim.send({ type: 'param', id: i, value: v[id] });
    });
    this.#markPreset(name);
  }

  /** Back to the tuned baseline, 0.25 ms steps, fast math. */
  reset() {
    this.applyPreset('baseline');
    this.dtSel.value = '0.25';
    this.sim.send({ type: 'dt', dtMs: 0.25 });
    this.fastChk.checked = true;
    this.sim.send({ type: 'fastmath', on: true });
  }

  /** Pull current parameter values from the simulation into the sliders. */
  async syncParams() {
    const r = await this.sim.request({ type: 'getparams' }, 'params');
    if (!this.baseline) {
      this.baseline = Object.fromEntries(PARAM_IDS.map((id, i) => [id, r.values[i]]));
      this.#markPreset('baseline');
    }
    PARAM_IDS.forEach((id, i) => {
      const v = r.values[i];
      if (Number.isFinite(v) && v > 0) {
        this.sliders[id].input.value = String(Math.min(1, Math.max(0, paramToSlider(id, v))));
        this.sliders[id].out.textContent = v.toPrecision(3);
      }
    });
  }

  toggle() {
    this.visible = !this.visible;
    this.root.hidden = !this.visible;
    if (this.visible) this.syncParams();
    return this.visible;
  }

  /** Called every animation frame; cheap unless visible. perf = {stats, rate, busy, spf, simd}. */
  update(f, perf, nowMs) {
    if (!this.synced && f) {
      this.synced = true;
      this.syncParams();
    }
    if (!this.visible || !f) return;
    this.mid.push(f.curv[12]);
    this.meanV.push(f.metrics[METRIC_INDEX.mean_v]);
    this.frameMs.push(perf.lastFrameMs);
    if (nowMs - this.lastText < 100) return;
    this.lastText = nowMs;
    const m = f.metrics, R = this.rows;
    const set = (k, t) => (R[k].textContent = t);
    set('fps', perf.stats.fps().toFixed(0));
    set('frame', `${perf.stats.avgMs().toFixed(1)} / ${perf.stats.p99Ms().toFixed(1)} / ${perf.stats.maxMs().toFixed(1)} ms`);
    set('sps', Math.round(f.stepsPerSec).toLocaleString('en-US'));
    set('ts', `${perf.rate.toFixed(2)}x`);
    set('spf', String(f.steps));
    set('busy', `${Math.round(perf.busy * 100)}%`);
    set('simwall', `${(f.simMs / 1000).toFixed(1)} s / ${perf.wallSec.toFixed(1)} s`);
    set('wasm', perf.simd ? 'SIMD' : 'scalar');
    for (const k of ['gait_hz', 'speed_bl_s', 'wavelength_bl', 'heading_rad', 'reversal_count', 'mean_v', 'peak_v', 'n_active',
      'sensory_mean_v', 'inter_mean_v', 'motor_mean_v', 'peak_curvature', 'body_length', 'path_length_bl', 'dist_to_food_bl',
      'dorsal_drive', 'ventral_drive']) set(k, formatMetric(k, m[METRIC_INDEX[k]]));
    const w = m[METRIC_INDEX.wavelength_bl];
    if (Number.isFinite(w) && w > 0) this.wl = Number.isFinite(this.wl) ? this.wl + 0.15 * (w - this.wl) : w;
    set('wavelength_bl', Number.isFinite(this.wl) ? `${this.wl.toFixed(2)} BL (smoothed)` : '-');
    set('dist_to_food_bl', m[METRIC_INDEX.dist_to_food_bl] < 0 ? 'no food' : formatMetric('dist_to_food_bl', m[METRIC_INDEX.dist_to_food_bl]));
    set('wave', m[METRIC_INDEX.wave_dir] > 0 ? 'head to tail (forward)' : m[METRIC_INDEX.wave_dir] < 0 ? 'tail to head (backward)' : 'none');
    set('state', f.aux[1] ? 'eating (pumping in the lawn)' : m[METRIC_INDEX.reversing] ? 'reversing' : m[METRIC_INDEX.gait_hz] > 0 ? 'crawling forward' : 'idle');
    set('avab', `${m[METRIC_INDEX.ava_v].toFixed(0)} / ${m[METRIC_INDEX.avb_v].toFixed(0)} mV`);
    plot(this.canvases.frames, this.frameMs.toArray(), 0, 40, '#ffd166');
    plot(this.canvases.curv, this.mid.toArray(), -8, 8, '#6cc4ff');
    plot(this.canvases.meanv, this.meanV.toArray(), -60, -30, '#9bff9b');
    bars(this.canvases.strip, Array.from(f.curv), 10);
  }
}
