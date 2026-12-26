use celegan_core::world::{World, WorldParams};

fn run(w: &mut World, secs: f32) {
    for _ in 0..(secs * 4000.0) as usize {
        w.step(0.25);
    }
}

/// Settle, measure which way the worm is really travelling, put food `ahead` body lengths along that
/// line (negative = behind), then crawl on. Returns (contrast, distance gained toward the food).
fn contrast_with_food(ahead: f32, secs: f32, seed: u64) -> (f32, f32) {
    let mut wp = WorldParams::default();
    wp.chemo_adapt = 10.0;
    let mut w = World::with_params(seed, wp);
    w.shortcuts.food_steer = 0.0; // this tests the sensor, so the worm must not turn toward the food
    run(&mut w, 30.0);
    let a = w.body().center();
    run(&mut w, 10.0);
    let b = w.body().center();
    let n = (b.0 - a.0).hypot(b.1 - a.1);
    let h = w.body().head();
    let food = (h.0 + ahead * (b.0 - a.0) / n, h.1 + ahead * (b.1 - a.1) / n);
    w.set_food(food.0, food.1, true);
    let dist = |w: &World| (w.body().head().0 - food.0).hypot(w.body().head().1 - food.1);
    let d0 = dist(&w);
    run(&mut w, secs);
    (w.food_contrast(), d0 - dist(&w))
}

/// Median of 9 starts: any one worm may turn or reverse by itself within the 12 s.
fn median_contrast(ahead: f32) -> (f32, f32) {
    let r: Vec<(f32, f32)> = std::thread::scope(|s| {
        let h: Vec<_> = (1..10).map(|k| s.spawn(move || contrast_with_food(ahead, 12.0, k))).collect();
        h.into_iter().map(|h| h.join().unwrap()).collect()
    });
    let med = |mut x: Vec<f32>| {
        x.sort_by(f32::total_cmp);
        x[4]
    };
    (med(r.iter().map(|q| q.0).collect()), med(r.iter().map(|q| q.1).collect()))
}

#[test]
fn contrast_is_positive_toward_food_and_negative_away() {
    let (c, gained) = median_contrast(6.0);
    assert!(gained > 1.0 && c > 0.05, "food ahead: contrast {c}, gained {gained} BL");
    let (c, gained) = median_contrast(-3.0);
    assert!(gained < -1.0 && c < -0.05, "food behind: contrast {c}, gained {gained} BL");
}

#[test]
fn dropping_food_is_not_itself_a_signal() {
    let (c, _) = contrast_with_food(1.0, 0.01, 1);
    assert!(c.abs() < 0.01, "contrast {c}");
}

/// ON and OFF cells respond in opposite directions, AWC included, compared with a food-blind twin.
#[test]
fn on_and_off_cells_have_opposite_signs() {
    let v = |food: bool, n: &str| {
        let mut wp = WorldParams::default();
        (wp.chemo_adapt, wp.net.homeo, wp.net.chem_scale) = (if food { 10.0 } else { 0.0 }, 1.0, 0.01);
        wp.chemo_gain = 0.0;
        let mut w = World::with_params(1, wp);
        w.set_food(-3.0, 0.0, true);
        w.set_noise(false);
        for _ in 0..40_000 {
            w.step(0.25);
        }
        (w.v()[w.neuron_index(n).unwrap()], w.food_contrast())
    };
    let (_, c) = v(true, "AWCL");
    assert!(c.abs() > 1e-4, "no contrast to test with");
    for (n, sign) in [("ASEL", 1.0f32), ("AWAL", 1.0), ("ASER", -1.0), ("AWCL", -1.0), ("AWCR", -1.0)] {
        let d = v(true, n).0 - v(false, n).0;
        assert!(d * sign * c.signum() > 0.0, "{n}: moved {d} mV for contrast {c}");
    }
}
