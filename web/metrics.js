// Pure helpers for the debug drawer (no DOM).

/** Fixed layout of the wasm metrics buffer (see wasm/src/lib.rs). */
export const METRIC_INDEX = {
  gait_hz: 0, speed_bl_s: 1, wavelength_bl: 2, wave_dir: 3, heading_rad: 4, reversing: 5,
  reversal_count: 6, peak_curvature: 7, body_length: 8, path_length_bl: 9, dist_to_food_bl: 10,
  mean_v: 11, peak_v: 12, n_active: 13, ava_v: 14, avb_v: 15, dorsal_drive: 16,
  ventral_drive: 17, sensory_mean_v: 18, inter_mean_v: 19, motor_mean_v: 20,
};

export class RingBuffer {
  constructor(n) {
    this.n = n;
    this.buf = new Array(n).fill(0);
    this.head = 0;
    this.count = 0;
  }
  push(v) {
    this.buf[this.head] = v;
    this.head = (this.head + 1) % this.n;
    this.count = Math.min(this.count + 1, this.n);
  }
  get length() {
    return this.count;
  }
  toArray() {
    const out = [];
    for (let i = 0; i < this.count; i++) out.push(this.buf[(this.head - this.count + i + this.n) % this.n]);
    return out;
  }
}

export class FrameStats {
  constructor(windowSize = 240) {
    this.ring = new RingBuffer(windowSize);
  }
  push(frameMs) {
    this.ring.push(frameMs);
  }
  avgMs() {
    const a = this.ring.toArray();
    return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  }
  fps() {
    const avg = this.avgMs();
    return avg > 0 ? 1000 / avg : 0;
  }
  p99Ms() {
    const a = this.ring.toArray().sort((x, y) => x - y);
    return a.length ? a[Math.floor(0.99 * (a.length - 1))] : 0;
  }
  maxMs() {
    const a = this.ring.toArray();
    return a.length ? Math.max(...a) : 0;
  }
}

/** Slider ids 0..5 are the wasm set_param contract: same order here. */
export const PARAM_RANGES = {
  muscle_gain: [0.3, 30],
  proprio_gain: [0.3, 6],
  noise_sigma: [0.05, 3],
  gap_scale: [0.005, 0.1],
  chem_scale: [0.015, 0.1],
  muscle_tau_ms: [15, 300],
  // ids 6.. follow the simulation's parameter order (proprio_lag, bias_avb, touch_current, chemo_gain)
  proprio_lag: [0.2, 4],
  bias_avb: [0.1, 3],
  touch_current: [5, 60],
  chemo_gain: [1, 100],
};
export const PARAM_IDS = Object.keys(PARAM_RANGES);

/** Plain-language descriptions of the tunings, for the Tunings panel. */
export const PARAM_HELP = {
  muscle_gain: 'how far the body bends per unit of muscle drive (strength)',
  proprio_gain: 'how strongly body bending feeds back to the motor neurons (keeps the wave travelling)',
  noise_sigma: 'random drive into the command neurons (spontaneity)',
  gap_scale: 'strength of electrical (gap-junction) coupling between neurons',
  chem_scale: 'strength of chemical synapses',
  muscle_tau_ms: 'how slowly muscles react (larger = smoother, slower gait)',
  proprio_lag: 'how many segments ahead or behind each motor neuron senses bending',
  bias_avb: 'steady forward drive (energy / urge to go)',
  touch_current: 'how hard a touch hits the touch neurons (this worm does not respond to touch)',
  chemo_gain: 'how strongly food smell drives the smell neurons (the steering to food is separate)',
};

/**
 * Behavioural presets: multipliers on the baseline tuning. Biologically motivated, not fitted:
 * well-fed worms dwell, starved worms roam (Gray et al. 2005). The blurbs say what each one does in this worm.
 */
export const PRESETS = {
  baseline: { label: 'Baseline', blurb: 'The tuned default: a calm crawler.', scale: {} },
  fed: {
    label: 'Well fed',
    blurb: 'Fed and settled: a slightly slower rhythm.',
    scale: { muscle_gain: 1.15, noise_sigma: 0.6, bias_avb: 0.8, chemo_gain: 0.5, muscle_tau_ms: 1.3 },
  },
  starved: {
    label: 'Starved',
    blurb: 'Hungry: more random drive and a stronger smell signal, slightly slower.',
    scale: { muscle_gain: 0.9, noise_sigma: 1.6, bias_avb: 1.1, chemo_gain: 2.5 },
  },
  excited: {
    label: 'Excited',
    blurb: 'Quicker muscles and faster bends, but it covers no more ground.',
    scale: { muscle_gain: 0.8, noise_sigma: 1.3, bias_avb: 1.8, muscle_tau_ms: 0.55, touch_current: 1.3 },
  },
  exhausted: {
    label: 'Exhausted',
    blurb: 'Out of energy: weak muscles and low drive, so it hardly gets anywhere.',
    scale: { muscle_gain: 0.5, noise_sigma: 0.5, bias_avb: 0.45, muscle_tau_ms: 1.6 },
  },
};

/** Parameter values for a preset: baseline x multiplier, clamped to each slider's range. */
export function presetValues(name, baseline) {
  const p = PRESETS[name];
  if (!p) throw new Error(`unknown preset ${name}`);
  const out = {};
  for (const id of PARAM_IDS) {
    const [lo, hi] = PARAM_RANGES[id];
    out[id] = Math.min(hi, Math.max(lo, baseline[id] * (p.scale[id] ?? 1)));
  }
  return out;
}

/** Map a 0..1 slider position to the parameter's value on a log scale. */
export function sliderToParam(id, t) {
  const r = PARAM_RANGES[id];
  if (!r) throw new Error(`unknown parameter ${id}`);
  const u = Math.min(Math.max(t, 0), 1);
  return Math.exp(Math.log(r[0]) + u * (Math.log(r[1]) - Math.log(r[0])));
}

export function paramToSlider(id, v) {
  const r = PARAM_RANGES[id];
  return (Math.log(v) - Math.log(r[0])) / (Math.log(r[1]) - Math.log(r[0]));
}

const FMT = {
  gait_hz: [2, ' Hz'], speed_bl_s: [3, ' BL/s'], wavelength_bl: [2, ' BL'], wave_dir: [0, ''],
  heading_rad: [2, ' rad'], reversing: [0, ''], reversal_count: [0, ''], peak_curvature: [1, ' /BL'],
  body_length: [3, ' BL'], path_length_bl: [2, ' BL'], dist_to_food_bl: [2, ' BL'], mean_v: [1, ' mV'],
  peak_v: [1, ' mV'], n_active: [0, ''], ava_v: [1, ' mV'], avb_v: [1, ' mV'], dorsal_drive: [2, ''],
  ventral_drive: [2, ''], sensory_mean_v: [1, ' mV'], inter_mean_v: [1, ' mV'], motor_mean_v: [1, ' mV'],
};

export function formatMetric(name, v) {
  const [d, unit] = FMT[name] ?? [2, ''];
  return `${Number.isFinite(v) ? v.toFixed(d) : '-'}${unit}`;
}
