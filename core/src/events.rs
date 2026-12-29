//! Event-based reversal detector. Separate from `World`'s own reversal counter, which averages speed over
//! 10 s and so misses reversals of a few seconds; that counter is frozen because the literature checks use it.

/// One backward run: start time, duration (s) and distance backed up (body lengths).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Reversal {
    pub start_s: f32,
    pub secs: f32,
    pub dist_bl: f32,
}

const SMOOTH_S: f32 = 1.0;
const MIN_SECS: f32 = 0.5;
const MIN_DIST_BL: f32 = 0.05;

/// Signed speed along the tail-to-head axis (BL/s), averaged over a centered 1 s window.
pub fn axial_speed(center: &[(f32, f32)], head: &[(f32, f32)], dt_s: f32) -> Vec<f32> {
    let raw: Vec<f32> = (1..center.len())
        .map(|i| {
            let (a, b, h) = (center[i - 1], center[i], head[i]);
            let (ux, uy) = (h.0 - b.0, h.1 - b.1);
            ((b.0 - a.0) * ux + (b.1 - a.1) * uy) / ux.hypot(uy).max(1e-6) / dt_s
        })
        .collect();
    let r = ((SMOOTH_S / dt_s / 2.0).round() as usize).max(1);
    (0..raw.len())
        .map(|i| {
            let w = &raw[i.saturating_sub(r)..(i + r + 1).min(raw.len())];
            w.iter().sum::<f32>() / w.len() as f32
        })
        .collect()
}

/// Backward runs lasting at least 0.5 s and covering at least 0.05 body lengths.
pub fn reversals(center: &[(f32, f32)], head: &[(f32, f32)], dt_s: f32) -> Vec<Reversal> {
    let v = axial_speed(center, head, dt_s);
    let mut out = vec![];
    let mut i = 0;
    while i < v.len() {
        if v[i] >= 0.0 {
            i += 1;
            continue;
        }
        let s = i;
        while i < v.len() && v[i] < 0.0 {
            i += 1;
        }
        let secs = (i - s) as f32 * dt_s;
        let dist_bl = -v[s..i].iter().sum::<f32>() * dt_s;
        if secs >= MIN_SECS && dist_bl >= MIN_DIST_BL {
            out.push(Reversal { start_s: s as f32 * dt_s, secs, dist_bl });
        }
    }
    out
}
