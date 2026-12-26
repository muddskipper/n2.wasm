use celegan_core::events::reversals;

const DT: f32 = 0.05;

/// A worm moving along x at the given speeds (BL/s, seconds each), with an undulation-like speed wobble.
fn track(parts: &[(f32, f32)]) -> (Vec<(f32, f32)>, Vec<(f32, f32)>) {
    let (mut x, mut t) = (0.0f32, 0.0f32);
    let (mut c, mut h) = (vec![], vec![]);
    for &(v, secs) in parts {
        for _ in 0..(secs / DT).round() as usize {
            t += DT;
            x += (v + 0.05 * (std::f32::consts::TAU * 0.6 * t).sin()) * DT;
            c.push((x, 0.0));
            h.push((x + 0.5, 0.0));
        }
    }
    (c, h)
}

#[test]
fn finds_short_reversals_the_ten_second_average_misses() {
    for secs in [1.0f32, 2.0, 3.0] {
        let (c, h) = track(&[(0.15, 10.0), (-0.15, secs), (0.15, 10.0)]);
        let r = reversals(&c, &h, DT);
        assert_eq!(r.len(), 1, "{secs} s reversal: {r:?}");
        assert!((r[0].secs - secs).abs() < 0.6 && (r[0].start_s - 10.0).abs() < 0.6, "{r:?}");
    }
}

#[test]
fn forward_crawling_and_a_pause_are_not_reversals() {
    let (c, h) = track(&[(0.15, 20.0), (0.0, 2.0), (0.15, 20.0)]);
    assert!(reversals(&c, &h, DT).is_empty());
}
