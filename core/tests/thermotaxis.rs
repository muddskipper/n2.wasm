use celegan_core::world::{Thermal, World};

const DT: f32 = 0.1;

/// Head temperature sampled every 5 s for `seconds`.
fn trace(seed: u64, th: Thermal, seconds: f32) -> Vec<f32> {
    let mut w = World::new(seed);
    w.set_thermal(Some(th));
    let mut out = vec![];
    for i in 0..(seconds * 1000.0 / DT) as usize {
        w.step(DT);
        if i % 50_000 == 49_999 {
            out.push(w.head_temperature().unwrap());
        }
    }
    out
}

/// Run `trace` for seeds 1..=3 on separate threads (each run is independent and deterministic).
fn traces(th: Thermal, seconds: f32) -> Vec<Vec<f32>> {
    std::thread::scope(|s| {
        let hs: Vec<_> = (1..=3u64).map(|seed| s.spawn(move || trace(seed, th, seconds))).collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    })
}

/// Mean of the last half of a trace: the worm loops around its target, so one sample is just a phase.
fn late_mean(t: &[f32]) -> f32 {
    let h = &t[t.len() / 2..];
    h.iter().sum::<f32>() / h.len() as f32
}

#[test]
fn field_sensing_basics() {
    // no field: nothing reported
    let mut w = World::new(1);
    assert!(w.head_temperature().is_none());
    assert_eq!(w.thermal_state(), (0.0, 0.0, 0.0));
    // head temperature follows the field, and can be removed again
    w.set_thermal(Some(Thermal { t0: 20.0, gx: 1.0, gy: 0.0, tc: 20.0 }));
    let h = w.body().head();
    assert!((w.head_temperature().unwrap() - (20.0 + h.0)).abs() < 1e-5);
    w.set_thermal(None);
    assert!(w.head_temperature().is_none());
    // warming is attractive when colder than Tc, aversive when warmer, neutral at Tc
    let th = Thermal { t0: 20.0, gx: 1.0, gy: 0.0, tc: 20.0 };
    assert!(th.seek(15.0) > 0.9 && th.seek(25.0) < -0.9 && th.seek(20.0).abs() < 1e-6);
    // gradient along +y; the worm starts heading +x, so +y is on its left and reads as positive
    let mut w = World::new(1);
    w.set_thermal(Some(Thermal { t0: 20.0, gx: 0.0, gy: 1.0, tc: 22.0 }));
    let (g, _, _) = w.thermal_state();
    assert!(g > 0.5, "warmer on the left should read as a positive lateral gradient, got {g}");
}

#[test]
fn warm_seeking_worm_settles_at_its_cultivation_temperature() {
    // starts near 20 degC, prefers 22; 1 degC per body length, along the heading and across it
    for (label, th, tol) in [
        ("along", Thermal { t0: 20.0, gx: 1.0, gy: 0.0, tc: 22.0 }, 0.8),
        ("across", Thermal { t0: 20.0, gx: 0.0, gy: 1.0, tc: 22.0 }, 1.0),
    ] {
        for (i, t) in traces(th, 200.0).iter().enumerate() {
            let m = late_mean(t);
            assert!((m - 22.0).abs() < tol, "{label}, seed {}: mean T {m} over the last 100 s ({t:?})", i + 1);
        }
    }
}

#[test]
fn cold_seeking_worm_reaches_its_cultivation_temperature() {
    // starts near 20 degC, prefers 18: it must get down to about 18 at some point
    let ts = traces(Thermal { t0: 20.0, gx: 1.0, gy: 0.0, tc: 18.0 }, 300.0);
    let reached = ts.iter().filter(|t| t.iter().cloned().fold(f32::MAX, f32::min) < 18.5).count();
    assert!(reached >= 2, "only {reached}/3 seeds reached 18.5 degC within 300 s");
}
