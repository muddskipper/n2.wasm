//! Behavioural metrics shared by `bench` and the browser readout, so every number
//! (gait Hz, speed, wavelength, ...) has exactly one definition.
//!
//! Computed over a rolling window of the most recent ~10 s (three periods of a 0.3 Hz crawl), sampled every 10 ms.

use crate::body::NSEG;
use std::collections::VecDeque;

const WINDOW_MS: f64 = 10_000.0;
const SAMPLE_EVERY_MS: f64 = 10.0;
/// Segments whose curvature is tracked: a mid-body reference and a nearby posterior one.
const SEG_A: usize = 9;
const SEG_B: usize = 13;
/// Ignore oscillations smaller than this peak-to-peak curvature (1/body-length).
const MIN_P2P: f32 = 0.5;

#[derive(Clone, Copy)]
struct Sample {
    t: f64,
    ka: f32,
    kb: f32,
    c: (f32, f32),
    h: (f32, f32),
}

#[derive(Clone, Default)]
pub struct GaitMetrics {
    samples: VecDeque<Sample>,
    last_t: f64,
}

/// Upward crossings of `level` (ms, linearly interpolated).
fn crossings_at(t: &[f64], x: &[f32], level: f32) -> Vec<f64> {
    let mut out = vec![];
    for i in 1..x.len() {
        let (a, b) = (x[i - 1] - level, x[i] - level);
        if a < 0.0 && b >= 0.0 {
            let f = (-a / (b - a)) as f64;
            out.push(t[i - 1] + f * (t[i] - t[i - 1]));
        }
    }
    out
}

/// Times (ms) of upward zero crossings of the mean-removed signal; empty if too flat.
/// The mean is re-estimated over a whole number of periods (first to last crossing)
/// so a partial period at the window edge cannot bias the zero level.
fn up_crossings(t: &[f64], x: &[f32]) -> Vec<f64> {
    if x.len() < 3 {
        return vec![];
    }
    let (lo, hi) = x.iter().fold((f32::MAX, f32::MIN), |(l, h), &v| (l.min(v), h.max(v)));
    if hi - lo < MIN_P2P {
        return vec![];
    }
    let mean = x.iter().sum::<f32>() / x.len() as f32;
    let first = crossings_at(t, x, mean);
    if first.len() < 2 {
        return first;
    }
    let (t0, t1) = (first[0], first[first.len() - 1]);
    let (mut sum, mut n) = (0.0f32, 0usize);
    for (ti, xi) in t.iter().zip(x) {
        if *ti >= t0 && *ti <= t1 {
            sum += xi;
            n += 1;
        }
    }
    crossings_at(t, x, sum / n.max(1) as f32)
}

impl GaitMetrics {
    pub fn new() -> GaitMetrics {
        GaitMetrics { samples: VecDeque::with_capacity(700), last_t: f64::NEG_INFINITY }
    }

    pub fn push(&mut self, t_ms: f64, curvature: &[f32; NSEG], center: (f32, f32), head: (f32, f32)) {
        if t_ms - self.last_t < SAMPLE_EVERY_MS {
            return;
        }
        self.last_t = t_ms;
        self.samples.push_back(Sample { t: t_ms, ka: curvature[SEG_A], kb: curvature[SEG_B], c: center, h: head });
        while self.samples.front().is_some_and(|s| t_ms - s.t > WINDOW_MS) {
            self.samples.pop_front();
        }
    }

    fn series(&self) -> (Vec<f64>, Vec<f32>, Vec<f32>) {
        let t = self.samples.iter().map(|s| s.t).collect();
        let a = self.samples.iter().map(|s| s.ka).collect();
        let b = self.samples.iter().map(|s| s.kb).collect();
        (t, a, b)
    }

    /// Peak-to-peak mid-body curvature (1/BL) over the window: oscillation amplitude,
    /// continuous even when the signal is too small for `gait_hz`.
    pub fn osc_p2p(&self) -> f32 {
        let (lo, hi) = self.samples.iter().fold((f32::MAX, f32::MIN), |(l, h), s| (l.min(s.ka), h.max(s.ka)));
        if hi < lo { 0.0 } else { hi - lo }
    }

    /// Dominant undulation frequency (Hz) from mid-body curvature; 0 if not oscillating.
    pub fn gait_hz(&self) -> f32 {
        let (t, a, _) = self.series();
        let cr = up_crossings(&t, &a);
        if cr.len() < 2 {
            return 0.0;
        }
        ((cr.len() - 1) as f64 / ((cr[cr.len() - 1] - cr[0]) / 1000.0)) as f32
    }

    /// Mean signed time lag (s) of posterior segment B behind anterior segment A, if measurable.
    fn lag_s(&self) -> Option<f32> {
        let (t, a, b) = self.series();
        let (ca, cb) = (up_crossings(&t, &a), up_crossings(&t, &b));
        if ca.len() < 2 || cb.is_empty() {
            return None;
        }
        let period = (ca[ca.len() - 1] - ca[0]) / (ca.len() - 1) as f64;
        let (mut sum, mut n) = (0.0, 0);
        for &x in &ca {
            let nearest = cb.iter().copied().min_by(|p, q| (p - x).abs().total_cmp(&(q - x).abs()))?;
            let lag = nearest - x;
            if lag.abs() < period / 2.0 {
                sum += lag;
                n += 1;
            }
        }
        (n > 0).then(|| (sum / n as f64 / 1000.0) as f32)
    }

    /// +1 if the curvature wave travels head->tail (forward crawling), -1 if tail->head, 0 unknown.
    pub fn wave_dir(&self) -> f32 {
        match self.lag_s() {
            Some(l) if l.abs() > 1e-4 => l.signum(),
            _ => 0.0,
        }
    }

    /// Spatial wavelength in body lengths, 0 if unknown.
    pub fn wavelength_bl(&self) -> f32 {
        let hz = self.gait_hz();
        match self.lag_s() {
            Some(l) if l.abs() > 1e-4 && hz > 0.0 => {
                let speed = (SEG_B - SEG_A) as f32 / NSEG as f32 / l.abs();
                speed / hz
            }
            _ => 0.0,
        }
    }

    /// Signed forward speed (body lengths/s) of the centre along the head direction.
    pub fn speed_bl_s(&self) -> f32 {
        let (Some(first), Some(last)) = (self.samples.front(), self.samples.back()) else {
            return 0.0;
        };
        let dt = ((last.t - first.t) / 1000.0) as f32;
        if dt < 0.5 {
            return 0.0;
        }
        let (mut ux, mut uy) = (0.0f32, 0.0f32);
        for s in &self.samples {
            ux += s.h.0 - s.c.0;
            uy += s.h.1 - s.c.1;
        }
        let n = ux.hypot(uy);
        if n < 1e-6 {
            return 0.0;
        }
        ((last.c.0 - first.c.0) * ux + (last.c.1 - first.c.1) * uy) / n / dt
    }

    /// Direction the head points from the centre, radians.
    pub fn heading_rad(&self) -> f32 {
        self.samples.back().map_or(0.0, |s| (s.h.1 - s.c.1).atan2(s.h.0 - s.c.0))
    }
}
