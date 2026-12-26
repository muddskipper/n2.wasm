use celegan_core::world::{World, METRIC_COUNT};

const IDX_GAIT_HZ: usize = 0;
const IDX_SPEED: usize = 1;
const IDX_PEAK_CURV: usize = 7;
const IDX_BODY_LEN: usize = 8;
const IDX_PATH: usize = 9;
const IDX_DIST_FOOD: usize = 10;
const IDX_MEAN_V: usize = 11;
const IDX_PEAK_V: usize = 12;
const IDX_N_ACTIVE: usize = 13;
const IDX_DORSAL: usize = 16;
const IDX_VENTRAL: usize = 17;
const IDX_SENSORY: usize = 18;
const IDX_MOTOR: usize = 20;

fn run(w: &mut World, ms: f32) {
    for _ in 0..(ms / 0.1) as usize {
        w.step(0.1);
    }
}

#[test]
fn metrics_vector_has_the_documented_layout_and_sane_values() {
    assert_eq!(METRIC_COUNT, 21);
    let mut w = World::new(1);
    let fresh = w.metrics_vector();
    assert_eq!(fresh[IDX_PATH], 0.0, "no path travelled yet");
    assert_eq!(fresh[6], 0.0, "no reversals yet");
    assert_eq!(fresh[IDX_DIST_FOOD], -1.0, "no food: distance is -1");

    run(&mut w, 30_000.0);
    let m = w.metrics_vector();
    assert!(m.iter().all(|x| x.is_finite()));
    assert!((m[IDX_BODY_LEN] - 1.0).abs() < 0.03, "body length {}", m[IDX_BODY_LEN]);
    assert!(m[IDX_MEAN_V] > -80.0 && m[IDX_MEAN_V] < 0.0);
    assert!(m[IDX_PEAK_V] >= m[IDX_MEAN_V]);
    assert!(m[IDX_N_ACTIVE] >= 0.0 && m[IDX_N_ACTIVE] <= 302.0);
    assert!(m[IDX_PEAK_CURV] >= 0.0);
    assert!(m[IDX_DORSAL].is_finite() && m[IDX_VENTRAL].is_finite());
    assert!(m[IDX_SENSORY] < 0.0 && m[IDX_MOTOR] < 0.0, "group means are membrane voltages");
    assert!(m[IDX_PATH] > fresh[IDX_PATH], "path length must grow");
    assert_eq!(m[IDX_GAIT_HZ], w.metrics().gait_hz());
    assert_eq!(m[IDX_SPEED], w.metrics().speed_bl_s());
}

#[test]
fn distance_to_food_tracks_the_head() {
    let mut w = World::new(2);
    w.set_food(3.0, 4.0, true);
    let h = w.body().head();
    let expect = (h.0 - 3.0).hypot(h.1 - 4.0);
    assert!((w.metrics_vector()[IDX_DIST_FOOD] - expect).abs() < 1e-4);
    w.set_food(0.0, 0.0, false);
    assert_eq!(w.metrics_vector()[IDX_DIST_FOOD], -1.0);
}

#[test]
fn reversals_are_counted_when_the_worm_backs_up() {
    // A paralysed-then-poked worm does not back up; a forced backward sine gait does.
    let mut w = World::new(3);
    w.set_noise(false);
    w.set_sine_bypass(true, -1.0);
    run(&mut w, 20_000.0);
    assert!(w.metrics_vector()[6] >= 1.0, "backward gait should register a reversal");
    assert_eq!(w.metrics_vector()[5], 1.0, "and report that it is reversing");
}

#[test]
fn no_reversal_is_counted_during_the_metric_warm_up() {
    // The speed estimate needs a full window; the start-up transient must not register as a reversal.
    let mut w = World::new(1);
    for _ in 0..(5_000.0 / 0.1) as usize {
        w.step(0.1);
        assert_eq!(w.metrics_vector()[6], 0.0, "reversal counted at {} ms", w.sim_time_ms());
        if w.sim_time_ms() > 5_000.0 {
            break;
        }
    }
}
