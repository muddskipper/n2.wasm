use celegan_core::body::NSEG;
use celegan_core::metrics::GaitMetrics;

/// Feed a synthetic travelling wave: `waves_per_bl` wavelengths along the body,
/// `dir = +1` means the wave runs head->tail. The body centre moves along +x at
/// `speed` BL/s with the head half a body length ahead of the centre.
fn feed(m: &mut GaitMetrics, seconds: f32, freq: f32, waves_per_bl: f32, dir: f32, speed: f32) {
    let steps = (seconds * 1000.0) as usize;
    for i in 0..steps {
        let t = i as f32 / 1000.0;
        let mut c = [0.0f32; NSEG];
        for (k, v) in c.iter_mut().enumerate() {
            let phase = freq * t - dir * waves_per_bl * k as f32 / NSEG as f32;
            *v = 6.0 * (std::f32::consts::TAU * phase).sin();
        }
        let cx = speed * t;
        m.push(i as f64, &c, (cx, 0.0), (cx + 0.5, 0.0));
    }
}

#[test]
fn metrics_recover_known_wave() {
    let mut m = GaitMetrics::new();
    feed(&mut m, 10.0, 0.6, 1.5, 1.0, 0.3);
    assert!((m.gait_hz() - 0.6).abs() < 0.6 * 0.03, "gait_hz {}", m.gait_hz());
    assert!((m.wavelength_bl() - 0.667).abs() < 0.667 * 0.05, "wavelength {}", m.wavelength_bl());
    assert_eq!(m.wave_dir(), 1.0);
    assert!((m.speed_bl_s() - 0.3).abs() < 0.3 * 0.05, "speed {}", m.speed_bl_s());
    assert!(m.heading_rad().abs() < 1e-3, "heading {}", m.heading_rad());
    assert!((m.osc_p2p() - 12.0).abs() < 0.5, "peak-to-peak {}", m.osc_p2p());

    let mut r = GaitMetrics::new();
    feed(&mut r, 10.0, 0.6, 1.5, -1.0, -0.3);
    assert_eq!(r.wave_dir(), -1.0);
    assert!((r.speed_bl_s() + 0.3).abs() < 0.3 * 0.05, "reverse speed {}", r.speed_bl_s());
}

#[test]
fn metrics_are_zero_when_nothing_happens() {
    let mut m = GaitMetrics::new();
    assert_eq!(m.gait_hz(), 0.0);
    feed(&mut m, 8.0, 0.0, 1.5, 1.0, 0.0);
    assert_eq!(m.gait_hz(), 0.0);
    assert_eq!(m.speed_bl_s(), 0.0);
}
