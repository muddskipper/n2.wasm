#![cfg(feature = "posture")]
use celegan_core::body::{Body, NSEG};
use celegan_core::posture::*;

/// A body whose centreline follows a travelling sine of tangent angle.
fn wave_body(lambda: f32, phase: f32) -> Body {
    let mut b = Body::new();
    let (mut x, mut y) = (0.0f32, 0.0f32);
    for k in 0..NSEG {
        let s = k as f32 / NSEG as f32;
        let ang = 1.0 * (std::f32::consts::TAU * (s / lambda - phase)).sin();
        x += ang.cos() / NSEG as f32;
        y += ang.sin() / NSEG as f32;
        b.x[k] = x;
        b.y[k] = y;
    }
    b
}

fn report(lambda: f32) -> PostureReport {
    let mut acc = PostureAccumulator::new();
    for i in 0..60 {
        acc.push(&wave_body(lambda, i as f32 / 60.0));
    }
    acc.report()
}

#[test]
fn basis_is_orthonormal() {
    let b = basis();
    for i in 0..N_MODES {
        for j in 0..N_MODES {
            let d: f32 = (0..N_PTS).map(|k| b[i][k] * b[j][k]).sum();
            assert!((d - if i == j { 1.0 } else { 0.0 }).abs() < 1e-4, "modes {i},{j}: {d}");
        }
    }
}

/// A real crawling wavelength (0.65 BL, Fang-Yen 2010) sits in the real posture space; a very long
/// wavelength (a lazy C-bend) does not.
#[test]
fn real_wavelength_fits_real_posture_space() {
    let real = report(0.65);
    let long = report(2.0);
    assert!(real.capture4 > 0.8, "capture4 {}", real.capture4);
    assert!(real.pair_ratio > 0.8, "a clean wave has two equal principal shapes: {}", real.pair_ratio);
    assert!(real.wave_overlap > long.wave_overlap, "overlap {} vs {}", real.wave_overlap, long.wave_overlap);
}
