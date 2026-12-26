//! The neuron update is exponential Euler, so a bigger step should only blur fast transients.
//! The browser runs 0.25 ms by default and 0.5 ms above 10x speed; this guards that the gait
//! measured with those steps stays within a few percent of the 0.1 ms reference.

use celegan_core::world::World;

/// Noise off: with it, two step sizes draw different noise and reverse at different moments, which is not a step-size error.
fn gait(dt: f32, seed: u64) -> (f32, f32, f32) {
    let mut w = World::new(seed);
    w.set_noise(false);
    // the baseline-adaptation transient lasts a few tens of seconds, so measure well after it
    for _ in 0..(50_000.0 / dt) as usize {
        w.step(dt);
    }
    let m = w.metrics();
    (m.gait_hz(), m.speed_bl_s(), m.wavelength_bl())
}

#[test]
fn larger_steps_keep_the_gait() {
    let (h0, s0, l0) = gait(0.1, 1);
    for dt in [0.25f32, 0.5] {
        let (h, s, l) = gait(dt, 1);
        assert!(((h - h0) / h0).abs() < 0.04, "dt {dt}: hz {h} vs {h0}");
        assert!(((s - s0) / s0).abs() < 0.08, "dt {dt}: speed {s} vs {s0}");
        assert!(((l - l0) / l0).abs() < 0.05, "dt {dt}: wavelength {l} vs {l0}");
    }
}
