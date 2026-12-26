//! Compare the simulated body shape with the real C. elegans posture space.
//!
//! Stephens et al. (PLoS Comput Biol 2008) showed that the tangent-angle shape of a crawling worm lies in
//! a very low-dimensional space (four "eigenworms" hold about 95% of the variance). We embed their
//! published basis (7 modes x 48 points, `data/eigenworms.txt`) and ask how well the simulated shapes
//! fall inside it.
//!
//! Orientation: the basis' index 0 is assumed to be the head end, like segment 0 of the body.

use crate::body::{Body, NSEG};

const BASIS_TXT: &str = include_str!("../data/eigenworms.txt");
pub const N_MODES: usize = 7;
pub const N_PTS: usize = 48;

/// The real posture modes, `[mode][point]`.
pub fn basis() -> Vec<[f32; N_PTS]> {
    let nums: Vec<f32> = BASIS_TXT
        .lines()
        .filter(|l| !l.starts_with('#'))
        .flat_map(|l| l.split_whitespace().map(|t| t.parse::<f32>().expect("eigenworm number")))
        .collect();
    assert_eq!(nums.len(), N_MODES * N_PTS);
    (0..N_MODES)
        .map(|m| {
            let mut r = [0.0; N_PTS];
            r.copy_from_slice(&nums[m * N_PTS..(m + 1) * N_PTS]);
            r
        })
        .collect()
}

/// Mean-removed tangent angle at `N_PTS` points along the centreline (head first).
pub fn tangent_angles(b: &Body) -> [f32; N_PTS] {
    let n = NSEG - 1;
    let mut ang = [0.0f32; NSEG - 1];
    let mut prev = 0.0f32;
    for k in 0..n {
        let a = (b.y[k + 1] - b.y[k]).atan2(b.x[k + 1] - b.x[k]);
        // unwrap relative to the previous chord
        let mut d = a - if k == 0 { a } else { prev };
        while d > std::f32::consts::PI {
            d -= std::f32::consts::TAU;
        }
        while d < -std::f32::consts::PI {
            d += std::f32::consts::TAU;
        }
        prev = if k == 0 { a } else { prev + d };
        ang[k] = prev;
    }
    let mut out = [0.0f32; N_PTS];
    for (i, o) in out.iter_mut().enumerate() {
        let u = i as f32 / (N_PTS - 1) as f32 * (n - 1) as f32;
        let (lo, f) = (u.floor() as usize, u - u.floor());
        let hi = (lo + 1).min(n - 1);
        *o = ang[lo] * (1.0 - f) + ang[hi] * f;
    }
    let mean = out.iter().sum::<f32>() / N_PTS as f32;
    out.iter_mut().for_each(|x| *x -= mean);
    out
}

#[derive(Clone, Copy, Debug, Default)]
pub struct PostureReport {
    /// Fraction of the shape variance inside the first 4 real modes (real worms: about 0.95).
    pub capture4: f32,
    /// ... and inside all 7 stored modes.
    pub capture7: f32,
    /// Fraction of the simulated top-2 principal shapes (the travelling-wave pair) lying in the real top-4 modes.
    pub wave_overlap: f32,
    /// Variance share of the simulated top-2 principal shapes.
    pub top2_share: f32,
    /// Second / first principal variance: 1 for a clean travelling wave.
    pub pair_ratio: f32,
}

#[derive(Clone, Default)]
pub struct PostureAccumulator {
    shapes: Vec<[f32; N_PTS]>,
}

impl PostureAccumulator {
    pub fn new() -> PostureAccumulator {
        PostureAccumulator { shapes: vec![] }
    }
    pub fn push(&mut self, b: &Body) {
        self.shapes.push(tangent_angles(b));
    }
    pub fn len(&self) -> usize {
        self.shapes.len()
    }
    pub fn is_empty(&self) -> bool {
        self.shapes.is_empty()
    }

    pub fn report(&self) -> PostureReport {
        let t = self.shapes.len();
        if t < 10 {
            return PostureReport::default();
        }
        let mut mean = [0.0f64; N_PTS];
        for s in &self.shapes {
            for i in 0..N_PTS {
                mean[i] += s[i] as f64 / t as f64;
            }
        }
        // covariance over time
        let mut cov = vec![0.0f64; N_PTS * N_PTS];
        for s in &self.shapes {
            let d: Vec<f64> = (0..N_PTS).map(|i| s[i] as f64 - mean[i]).collect();
            for i in 0..N_PTS {
                for j in 0..=i {
                    cov[i * N_PTS + j] += d[i] * d[j] / t as f64;
                }
            }
        }
        for i in 0..N_PTS {
            for j in 0..i {
                cov[j * N_PTS + i] = cov[i * N_PTS + j];
            }
        }
        let total: f64 = (0..N_PTS).map(|i| cov[i * N_PTS + i]).sum();
        if total < 1e-12 {
            return PostureReport::default();
        }
        let basis = basis();
        let var_in = |m: usize| -> f64 {
            let b: Vec<f64> = basis[m].iter().map(|&x| x as f64).collect();
            let mut v = 0.0;
            for i in 0..N_PTS {
                for j in 0..N_PTS {
                    v += b[i] * cov[i * N_PTS + j] * b[j];
                }
            }
            v
        };
        let capture4 = (0..4).map(var_in).sum::<f64>() / total;
        let capture7 = (0..N_MODES).map(var_in).sum::<f64>() / total;
        let (vals, vecs) = jacobi_eigen(cov, N_PTS);
        let mut order: Vec<usize> = (0..N_PTS).collect();
        order.sort_by(|&a, &b| vals[b].total_cmp(&vals[a]));
        let mut overlap = 0.0;
        for &k in &order[..2] {
            let u: Vec<f64> = (0..N_PTS).map(|i| vecs[i * N_PTS + k]).collect();
            for m in 0..4 {
                let dot: f64 = (0..N_PTS).map(|i| u[i] * basis[m][i] as f64).sum();
                overlap += dot * dot / 2.0;
            }
        }
        PostureReport {
            capture4: capture4 as f32,
            capture7: capture7 as f32,
            wave_overlap: overlap as f32,
            top2_share: ((vals[order[0]] + vals[order[1]]) / total) as f32,
            pair_ratio: (vals[order[1]] / vals[order[0]].max(1e-30)) as f32,
        }
    }
}

/// Cyclic Jacobi eigen-decomposition of a symmetric `n x n` matrix (row-major). Returns (eigenvalues,
/// eigenvectors as columns, row-major).
fn jacobi_eigen(mut a: Vec<f64>, n: usize) -> (Vec<f64>, Vec<f64>) {
    let mut v = vec![0.0f64; n * n];
    for i in 0..n {
        v[i * n + i] = 1.0;
    }
    for _ in 0..60 {
        let mut off = 0.0;
        for i in 0..n {
            for j in 0..i {
                off += a[i * n + j] * a[i * n + j];
            }
        }
        if off < 1e-22 {
            break;
        }
        for p in 0..n {
            for q in (p + 1)..n {
                let apq = a[p * n + q];
                if apq.abs() < 1e-300 {
                    continue;
                }
                let theta = (a[q * n + q] - a[p * n + p]) / (2.0 * apq);
                let t = theta.signum() / (theta.abs() + (theta * theta + 1.0).sqrt());
                let (c, s) = (1.0 / (t * t + 1.0).sqrt(), t / (t * t + 1.0).sqrt());
                for k in 0..n {
                    let (akp, akq) = (a[k * n + p], a[k * n + q]);
                    a[k * n + p] = c * akp - s * akq;
                    a[k * n + q] = s * akp + c * akq;
                }
                for k in 0..n {
                    let (apk, aqk) = (a[p * n + k], a[q * n + k]);
                    a[p * n + k] = c * apk - s * aqk;
                    a[q * n + k] = s * apk + c * aqk;
                }
                for k in 0..n {
                    let (vkp, vkq) = (v[k * n + p], v[k * n + q]);
                    v[k * n + p] = c * vkp - s * vkq;
                    v[k * n + q] = s * vkp + c * vkq;
                }
            }
        }
    }
    ((0..n).map(|i| a[i * n + i]).collect(), v)
}
