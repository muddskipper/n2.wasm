use celegan_core::body::{Body, NSEG};

const DT_MS: f32 = 1.0;

/// Travelling curvature wave. `dir = +1`: wave runs head->tail (forward crawling).
fn wave(t_s: f32, amp: f32, freq: f32, dir: f32) -> [f32; NSEG] {
    let mut d = [0.0f32; NSEG];
    for (k, v) in d.iter_mut().enumerate() {
        *v = amp * (std::f32::consts::TAU * (freq * t_s - dir * k as f32 / NSEG as f32)).sin();
    }
    d
}

/// Displacement of the body centre along the initial head direction (+x).
fn run(body: &mut Body, seconds: f32, mut drive: impl FnMut(f32) -> [f32; NSEG]) -> f32 {
    let (x0, _) = body.center();
    let steps = (seconds * 1000.0 / DT_MS) as usize;
    for i in 0..steps {
        let t = i as f32 * DT_MS / 1000.0;
        body.step(DT_MS, &drive(t));
    }
    body.center().0 - x0
}

#[test]
fn straight_body_no_drive_stays_put() {
    let mut b = Body::new();
    let (x0, y0) = b.center();
    run(&mut b, 10.0, |_| [0.0; NSEG]);
    let (x1, y1) = b.center();
    assert!((x1 - x0).abs() < 1e-4 && (y1 - y0).abs() < 1e-4, "moved ({}, {})", x1 - x0, y1 - y0);
    assert!(b.head().0 > b.center().0, "head must start at +x");
}

#[test]
fn length_preserved() {
    let mut b = Body::new();
    assert!((b.length() - 1.0).abs() < 1e-3);
    for i in 0..20_000 {
        let t = i as f32 / 1000.0;
        b.step(DT_MS, &wave(t, 6.0, 0.6, 1.0));
        if i % 1000 == 0 {
            assert!((b.length() - 1.0).abs() < 0.03, "length {} at t={t}", b.length());
        }
    }
}

#[test]
fn travelling_wave_moves_forward() {
    let mut b = Body::new();
    let dx = run(&mut b, 20.0, |t| wave(t, 6.0, 0.6, 1.0));
    assert!(dx > 0.5, "forward displacement {dx} BL in 20 s");
}

#[test]
fn reverse_wave_moves_backward() {
    let mut b = Body::new();
    let dx = run(&mut b, 20.0, |t| wave(t, 6.0, 0.6, -1.0));
    assert!(dx < -0.5, "backward displacement {dx} BL in 20 s");
}

#[test]
fn finite_under_extreme_drive() {
    let mut b = Body::new();
    run(&mut b, 10.0, |_| [50.0; NSEG]);
    let mut b2 = Body::new();
    run(&mut b2, 10.0, |t| {
        let s = if ((t * 10.0) as i32) % 2 == 0 { 50.0 } else { -50.0 };
        [s; NSEG]
    });
    for body in [&b, &b2] {
        assert!(body.x.iter().chain(body.y.iter()).all(|v| v.is_finite()));
        assert!((body.length() - 1.0).abs() < 0.03);
    }
}
