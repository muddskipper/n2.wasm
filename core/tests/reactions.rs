//! Which neurons, when fired, make the worm react? Generates `core/data/reactions.json` for the
//! connectome viewer's highlighting. Run with:
//!   cargo test --release -p celegan_core --test reactions -- --ignored --nocapture
//! Each neuron is fired (the viewer's 100 pA, 400 ms pulse) in three seeded worms after the gait has
//! settled, and the next 10 s are compared with an identical worm that was not stimulated.

use celegan_core::connectome::N_NEURONS;
use celegan_core::world::World;

const DT: f32 = 0.1;
const SEEDS: [u64; 3] = [1, 2, 3];
const SETTLE_MS: f32 = 8_000.0; // past the reversal detector's warm-up
const WATCH_MS: f32 = 10_000.0;

#[derive(Clone, Copy, Default)]
struct Outcome {
    reversals: f32,  // reversal events in the window
    progress: f32,   // net travel along the instantaneous heading, BL
    turn: f32,       // heading change over the window, rad
    worst3: f32,     // worst 3 s progress window, BL
}

fn heading(w: &World) -> f32 {
    let (c, h) = (w.body().center(), w.body().head());
    (h.1 - c.1).atan2(h.0 - c.0)
}

fn run(seed: u64, fire: Option<usize>) -> Outcome {
    let mut w = World::new(seed);
    for _ in 0..(SETTLE_MS / DT) as usize {
        w.step(DT);
    }
    if let Some(i) = fire {
        w.stimulate(i);
    }
    let rev0 = w.metrics_vector()[6];
    let h0 = heading(&w);
    let mut last = w.body().center();
    let (mut p, mut hist) = (0.0f32, vec![0.0f32]);
    for i in 0..(WATCH_MS / DT) as usize {
        w.step(DT);
        if i % 1000 == 999 {
            let (c, h) = (w.body().center(), w.body().head());
            let (ux, uy) = (h.0 - c.0, h.1 - c.1);
            let n = ux.hypot(uy).max(1e-6);
            p += ((c.0 - last.0) * ux + (c.1 - last.1) * uy) / n;
            last = c;
            hist.push(p);
        }
    }
    let mut dh = heading(&w) - h0;
    while dh > std::f32::consts::PI { dh -= 2.0 * std::f32::consts::PI; }
    while dh < -std::f32::consts::PI { dh += 2.0 * std::f32::consts::PI; }
    let worst3 = (30..hist.len()).map(|k| hist[k] - hist[k - 30]).fold(f32::MAX, f32::min);
    Outcome { reversals: w.metrics_vector()[6] - rev0, progress: p, turn: dh, worst3 }
}

/// 0 none, 1 reversal, 2 speed-up, 3 slow/stop, 4 turn
fn classify(ctrl: &Outcome, s: &Outcome) -> u8 {
    // Relative to the unstimulated twin, with true 3 s windows. This circuit is not very responsive to a single
    // neuron (a 2 s pulse on every neuron flagged only one), so the bars are low: the table ranks which
    // neurons move the worm most, it does not claim each one reverses it.
    if s.reversals > ctrl.reversals + 0.5 || s.worst3 < ctrl.worst3 - 0.25 {
        1
    } else if s.progress < 0.7 * ctrl.progress.max(0.2) {
        3
    } else if s.progress > 1.3 * ctrl.progress.max(0.2) {
        2
    } else if (s.turn - ctrl.turn).abs() > 0.5 {
        4
    } else {
        0
    }
}

#[test]
#[ignore = "slow (a few minutes): regenerates core/data/reactions.json"]
fn generate_reactions() {
    let ctrl: Vec<Outcome> = SEEDS.iter().map(|&s| run(s, None)).collect();
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get()).min(16);
    let idx: Vec<usize> = (0..N_NEURONS).collect();
    let results: Vec<(usize, [u8; 3])> = std::thread::scope(|sc| {
        let hs: Vec<_> = idx
            .chunks(N_NEURONS.div_ceil(threads))
            .map(|chunk| {
                let ctrl = &ctrl;
                sc.spawn(move || {
                    chunk
                        .iter()
                        .map(|&i| {
                            let mut codes = [0u8; 3];
                            for (k, &seed) in SEEDS.iter().enumerate() {
                                codes[k] = classify(&ctrl[k], &run(seed, Some(i)));
                            }
                            (i, codes)
                        })
                        .collect::<Vec<_>>()
                })
            })
            .collect();
        hs.into_iter().flat_map(|h| h.join().unwrap()).collect()
    });
    let w = World::new(1);
    let mut out = String::from("{\n");
    let mut counts = [0usize; 5];
    for (n, (i, codes)) in results.iter().enumerate() {
        // majority class among the seeds that reacted; strength = fraction of seeds agreeing
        let mut best = (0u8, 0usize);
        for c in 1..=4u8 {
            let k = codes.iter().filter(|&&x| x == c).count();
            if k > best.1 { best = (c, k); }
        }
        let (code, strength) = if best.1 >= 2 { (best.0, best.1 as f32 / 3.0) } else { (0, 0.0) };
        counts[code as usize] += 1;
        if code > 0 {
            println!("{:>6} -> {} ({:.2})", w.neuron_name(*i), ["", "reverse", "speed up", "slow", "turn"][code as usize], strength);
        }
        out.push_str(&format!("  \"{}\": [{}, {:.2}]{}\n", w.neuron_name(*i), code, strength, if n + 1 < results.len() { "," } else { "" }));
    }
    out.push_str("}\n");
    println!("counts none/reverse/speed/slow/turn = {counts:?}");
    std::fs::write(concat!(env!("CARGO_MANIFEST_DIR"), "/data/reactions.json"), out).unwrap();
}
