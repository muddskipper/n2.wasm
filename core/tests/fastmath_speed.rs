use celegan_core::world::World;

const DT: f32 = 0.1;

/// (forward speed BL/s over 40 s after a 20 s warm-up, gait Hz, mean neuron voltage mV)
fn stats(seed: u64, fast: bool) -> (f32, f32, f32) {
    let mut w = World::new(seed);
    w.set_fast_math(fast);
    for _ in 0..(20_000.0 / DT) as usize {
        w.step(DT);
    }
    let start = w.body().center();
    let mut path = 0.0f32;
    let mut last = start;
    let mut vsum = 0.0f64;
    let mut n = 0usize;
    for i in 0..(40_000.0 / DT) as usize {
        w.step(DT);
        if i % 100 == 0 {
            let c = w.body().center();
            path += (c.0 - last.0).hypot(c.1 - last.1);
            last = c;
            vsum += w.v().iter().map(|&x| x as f64).sum::<f64>() / w.v().len() as f64;
            n += 1;
        }
    }
    (path / 40.0, w.metrics().gait_hz(), (vsum / n as f64) as f32)
}

/// Fast math must not change the behaviour: same crawl speed and gait frequency as exact math.
/// (A 4e-4 error in the old polynomial made the gait jitter at 7 Hz and slowed the worm 4x.)
#[test]
fn fast_math_matches_exact_math_behaviour() {
    for seed in 1..=2u64 {
        let (exact, fast) = std::thread::scope(|s| {
            let h1 = s.spawn(move || stats(seed, false));
            let h2 = s.spawn(move || stats(seed, true));
            (h1.join().unwrap(), h2.join().unwrap())
        });
        assert!((fast.0 / exact.0 - 1.0).abs() < 0.05, "seed {seed}: speed exact {} vs fast {}", exact.0, fast.0);
        assert!((fast.1 - exact.1).abs() < 0.05, "seed {seed}: gait exact {} Hz vs fast {} Hz", exact.1, fast.1);
        assert!((fast.2 - exact.2).abs() < 0.5, "seed {seed}: mean V exact {} vs fast {}", exact.2, fast.2);
    }
}
