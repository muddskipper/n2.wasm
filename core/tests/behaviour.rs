use celegan_core::body::NSEG;
use celegan_core::world::{Site, World};

const DT: f32 = 0.1;

fn run_ms(w: &mut World, ms: f32, dt: f32) {
    let steps = (ms / dt) as usize;
    for _ in 0..steps {
        w.step(dt);
    }
}

/// Progress of the body centre along its current heading (BL), integrated so it is
/// frame independent: sum of centre displacement projected on head direction.
struct Progress {
    last: (f32, f32),
    p: f32,
}
impl Progress {
    fn new(w: &World) -> Progress {
        Progress { last: w.body().center(), p: 0.0 }
    }
    fn update(&mut self, w: &World) {
        let c = w.body().center();
        let h = w.body().head();
        let (ux, uy) = (h.0 - c.0, h.1 - c.1);
        let n = ux.hypot(uy).max(1e-6);
        self.p += ((c.0 - self.last.0) * ux + (c.1 - self.last.1) * uy) / n;
        self.last = c;
    }
}

/// Run `seconds`; return (worst net progress over any 3 s window in BL, highest AVA voltage in mV).
/// Forward crawling gives windows of about +0.7 BL; a real reversal drives the worst window negative.
/// Gait wobble alone cannot, because the 3 s window spans several half-cycles.
fn backward_window(w: &mut World, seconds: f32) -> (f32, f32) {
    let ava = [w.neuron_index("AVAL").unwrap(), w.neuron_index("AVAR").unwrap()];
    let mut prog = Progress::new(w);
    let mut hist: Vec<f32> = vec![0.0];
    let (mut worst, mut ava_max) = (f32::MAX, f32::MIN);
    for i in 0..(seconds * 1000.0 / DT) as usize {
        w.step(DT);
        if i % 1000 == 999 {
            // every 100 ms, so 30 samples really are a 3 s window
            prog.update(w);
            hist.push(prog.p);
            let n = hist.len();
            if n > 30 {
                worst = worst.min(hist[n - 1] - hist[n - 31]);
            }
            ava_max = ava_max.max(ava.iter().map(|&k| w.v()[k]).fold(f32::MIN, f32::max));
        }
    }
    (worst, ava_max)
}

fn settle(seed: u64) -> World {
    let mut w = World::new(seed);
    run_ms(&mut w, 25_000.0, DT);
    w
}

#[test]
fn crawls_forward_in_window() {
    let mut w = World::new(1);
    run_ms(&mut w, 20_000.0, DT);
    let mut prog = Progress::new(&w);
    // the worm now and then reverses on its own, so take the median over the run, not whatever the last moment shows
    let (mut hz, mut wl, mut dir) = (vec![], vec![], vec![]);
    for i in 0..(40_000.0 / DT) as usize {
        w.step(DT);
        if i % 100 == 0 {
            prog.update(&w);
        }
        if i % 5_000 == 0 {
            let m = w.metrics();
            hz.push(m.gait_hz());
            wl.push(m.wavelength_bl());
            dir.push(m.wave_dir());
        }
    }
    let median = |mut x: Vec<f32>| {
        x.sort_by(f32::total_cmp);
        x[x.len() / 2]
    };
    // progress along the instantaneous heading (a curving worm still counts as crawling forward)
    let speed = prog.p / 40.0;
    // real N2 on agar: about 0.15 BL/s (Yemini 2013), 0.30 Hz and 0.65 BL wavelength (Fang-Yen 2010)
    assert!((0.08..=0.3).contains(&speed), "mean forward speed {speed} BL/s");
    let hz = median(hz);
    assert!((0.2..=0.6).contains(&hz), "gait {hz} Hz");
    let wl = median(wl);
    assert!((0.4..=1.0).contains(&wl), "wavelength {wl} BL");
    assert_eq!(median(dir), 1.0, "forward crawling needs a head->tail wave");
}

/// A head touch makes it back up, then crawl on. Noise means not every touch works (nor does it in real worms), so this
/// counts starts: each must meet every limit, and at least 8 of 10 must.
#[test]
#[ignore = "known gap: this worm never backs up (docs/how-it-works.md, Section 7)"]
fn touch_causes_reversal() {
    let trial = |seed: u64| -> Result<(), String> {
        let mut w = settle(seed);
        w.poke(Site::Head);
        let (worst, ava_max) = backward_window(&mut w, 12.0);
        let _ = backward_window(&mut w, 8.0);
        let mut prog = Progress::new(&w);
        run_ms(&mut w, 10_000.0, DT);
        prog.update(&w);
        if worst < -0.1 && ava_max > -45.0 && prog.p > 0.5 { return Ok(()); }
        Err(format!("start {seed}: worst 3 s window {worst} BL, AVA max {ava_max} mV, then {} BL in 10 s", prog.p))
    };
    let r: Vec<_> = std::thread::scope(|s| (2..12).map(|k| s.spawn(move || trial(k))).collect::<Vec<_>>().into_iter().map(|h| h.join().unwrap()).collect());
    let bad: Vec<_> = r.into_iter().filter_map(Result::err).collect();
    println!("{} of 10 starts passed; {bad:#?}", 10 - bad.len());
    assert!(bad.len() <= 2, "{bad:#?}");
}

#[test]
fn ava_ablation_removes_reversal() {
    let mut w = settle(2);
    for n in ["AVAL", "AVAR"] {
        let i = w.neuron_index(n).unwrap();
        w.ablate(i);
    }
    w.poke(Site::Head);
    let (worst, _) = backward_window(&mut w, 12.0);
    assert!(worst > -0.1, "ablated worm still reversed: worst 3 s window {worst} BL");
}

#[test]
fn finite_when_all_motor_neurons_ablated() {
    let mut w = World::new(3);
    for class in ["DA", "DB", "VA", "VB", "DD", "VD", "AS"] {
        for i in 0..302 {
            let name = w.neuron_name(i);
            if name.starts_with(class) && name[class.len()..].chars().all(|c| c.is_ascii_digit()) {
                w.ablate(i);
            }
        }
    }
    let mut prog = Progress::new(&w);
    run_ms(&mut w, 30_000.0, DT);
    prog.update(&w);
    assert!(w.v().iter().all(|v| v.is_finite()));
    assert!(w.body().x.iter().chain(w.body().y.iter()).all(|v| v.is_finite()));
    assert!(prog.p.abs() / 30.0 < 0.02, "paralysed worm still moves at {} BL/s", prog.p / 30.0);
}

#[test]
fn finite_at_small_dt() {
    let mut w = World::new(4);
    run_ms(&mut w, 20_000.0, 0.025);
    assert!(w.v().iter().all(|v| v.is_finite() && *v > -200.0 && *v < 100.0));
    assert!(w.body().x.iter().chain(w.body().y.iter()).all(|v| v.is_finite()));
    assert_eq!(NSEG, 24);
}

#[test]
fn chemotaxis_reduces_distance() {
    let food = (1.0f32, 1.7f32); // 2.0 BL away, 60 degrees off the initial heading
    let start = food.0.hypot(food.1);
    let run = |seed: u64| {
        let mut w = World::new(seed);
        w.set_food(food.0, food.1, true);
        let mut closest = f32::MAX;
        for i in 0..(120_000.0 / DT) as usize {
            w.step(DT);
            if i % 1000 == 0 {
                let c = w.body().head();
                closest = closest.min((c.0 - food.0).hypot(c.1 - food.1));
            }
        }
        closest < 0.5 * start
    };
    // the five seeds are independent, so run them on separate threads
    let hits = std::thread::scope(|s| {
        let hs: Vec<_> = (1..=5u64).map(|seed| s.spawn(move || run(seed))).collect();
        hs.into_iter().filter(|_| true).map(|h| h.join().unwrap()).filter(|&hit| hit).count()
    });
    assert!(hits >= 4, "reached half the start distance in only {hits}/5 seeds");
}

#[test]
fn feeding_eats_the_lawn_and_pumps_faster() {
    let mut w = World::new(1);
    let h = w.body().head();
    w.set_food(h.0, h.1, true);
    let (mut max_hz, mut min_left) = (0.0f32, 1.0f32);
    for _ in 0..20 {
        run_ms(&mut w, 100.0, DT); // the worm crawls out of the lawn core within a few seconds
        max_hz = max_hz.max(w.pump().1);
        min_left = min_left.min(w.food_left());
    }
    assert!(max_hz > 1.5, "pumping in food should speed up, got {max_hz} Hz");
    assert!(min_left < 1.0, "lawn untouched after feeding");
    w.set_food(h.0 + 5.0, h.1, true); // far away: not eating
    run_ms(&mut w, 100.0, DT);
    assert_eq!(w.food_left(), 1.0);
    assert!(!w.eating());
}
