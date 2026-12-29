//! Scorecard: does the simulated worm obey well-established neuron -> behaviour results?
//!
//! Each row is a published causal finding (laser ablation or stimulation in real worms). The sim is
//! given the same manipulation and has to show the same direction of effect. Run with
//! `cargo run -p bench --release -- literature`.

use celegan_core::world::{Site, World};
use rayon::prelude::*;

const DT: f32 = 0.1;
const SEEDS: [u64; 3] = [1, 2, 3];

#[derive(Clone, Copy, Debug, PartialEq)]
enum Expect {
    /// Firing it makes the worm back up.
    FireReverses,
    /// Firing it must not make the worm back up (forward / neutral).
    FireNoReverse,
    /// After ablating all of them a head poke no longer reverses the worm.
    AblatedNoReversal,
    /// After ablating them the worm still reverses (control).
    AblatedStillReverses,
    /// After ablating them forward crawling is clearly slower than normal.
    AblatedSlower,
}

struct Row {
    neurons: &'static [&'static str],
    expect: Expect,
    source: &'static str,
}

const ROWS: &[Row] = &[
    Row { neurons: &["AVAL", "AVAR"], expect: Expect::FireReverses, source: "AVA drives backward crawling (Chalfie 1985; Gray 2005; Kawano 2011)" },
    Row { neurons: &["AVDL", "AVDR"], expect: Expect::FireReverses, source: "AVD backward command (Chalfie 1985)" },
    Row { neurons: &["AVEL", "AVER"], expect: Expect::FireReverses, source: "AVE backward command (Chalfie 1985)" },
    Row { neurons: &["ASHL", "ASHR"], expect: Expect::FireReverses, source: "ASH nociceptors trigger avoidance reversals (Kaplan & Horvitz 1993; Hilliard 2005)" },
    Row { neurons: &["ALML", "ALMR"], expect: Expect::FireReverses, source: "anterior touch (ALM) -> reversal (Chalfie 1985)" },
    Row { neurons: &["AVM"], expect: Expect::FireReverses, source: "anterior touch (AVM) -> reversal (Chalfie 1985)" },
    Row { neurons: &["RIML", "RIMR"], expect: Expect::FireReverses, source: "RIM promotes reversals (Gray 2005; Piggott 2011)" },
    Row { neurons: &["AVBL", "AVBR"], expect: Expect::FireNoReverse, source: "AVB drives forward crawling (Chalfie 1985; Kawano 2011)" },
    Row { neurons: &["PVCL", "PVCR"], expect: Expect::FireNoReverse, source: "PVC drives forward crawling (Chalfie 1985)" },
    Row { neurons: &["PLML", "PLMR"], expect: Expect::FireNoReverse, source: "posterior touch (PLM) accelerates forward, never reverses (Chalfie 1985)" },
    Row { neurons: &["AVAL", "AVAR"], expect: Expect::AblatedNoReversal, source: "AVA ablation abolishes backward movement (Chalfie 1985)" },
    Row { neurons: &["ALML", "ALMR", "AVM"], expect: Expect::AblatedNoReversal, source: "ablating ALM+AVM removes the anterior touch reflex (Chalfie & Sulston 1981)" },
    Row { neurons: &["PLML", "PLMR"], expect: Expect::AblatedStillReverses, source: "PLM is not needed for the head-touch reversal (Chalfie 1985)" },
    Row { neurons: &["AVBL", "AVBR"], expect: Expect::AblatedSlower, source: "AVB ablation impairs forward locomotion (Chalfie 1985)" },
];

#[derive(Clone, Copy, Default)]
struct Out {
    reversals: f32,
    worst3: f32,
    progress: f32,
}

fn settle(seed: u64, ablate: &[&str]) -> World {
    let mut w = World::new(seed);
    for n in ablate {
        let i = w.neuron_index(n).unwrap_or_else(|| panic!("no neuron {n}"));
        w.ablate(i);
    }
    for _ in 0..(25_000.0 / DT) as usize {
        w.step(DT);
    }
    w
}

fn watch(w: &mut World, secs: f32) -> Out {
    let rev0 = w.metrics_vector()[6];
    let mut last = w.body().center();
    let (mut p, mut hist) = (0.0f32, vec![0.0f32]);
    for i in 0..(secs * 1000.0 / DT) as usize {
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
    let worst3 = (30..hist.len()).map(|k| hist[k] - hist[k - 30]).fold(f32::MAX, f32::min);
    Out { reversals: w.metrics_vector()[6] - rev0, worst3, progress: p }
}

fn reversed(o: &Out) -> bool {
    o.reversals > 0.5 || o.worst3 < -0.1
}

/// For each start: did it match, and the number the paper's table shows (lowest net movement in any 3 s, or for the
/// last row the share of the normal distance).
fn run_row(r: &Row) -> Vec<(bool, f32)> {
    SEEDS
        .par_iter()
        .map(|&seed| {
            match r.expect {
                Expect::FireReverses | Expect::FireNoReverse => {
                    let mut w = settle(seed, &[]);
                    for n in r.neurons {
                        let i = w.neuron_index(n).unwrap();
                        w.stimulate(i);
                    }
                    let o = watch(&mut w, 10.0);
                    (reversed(&o) == (r.expect == Expect::FireReverses), o.worst3)
                }
                Expect::AblatedNoReversal | Expect::AblatedStillReverses => {
                    let mut w = settle(seed, r.neurons);
                    w.poke(Site::Head);
                    let o = watch(&mut w, 10.0);
                    (reversed(&o) == (r.expect == Expect::AblatedStillReverses), o.worst3)
                }
                Expect::AblatedSlower => {
                    let ctrl = watch(&mut settle(seed, &[]), 10.0).progress;
                    let abl = watch(&mut settle(seed, r.neurons), 10.0).progress;
                    (abl < 0.6 * ctrl, abl / ctrl)
                }
            }
        })
        .collect()
}

pub fn run() {
    let mut total = 0;
    let mut rows_ok = 0;
    for r in ROWS {
        let starts = run_row(r);
        let k = starts.iter().filter(|s| s.0).count();
        total += k;
        let ok = k * 2 > SEEDS.len();
        rows_ok += ok as usize;
        println!("{} {}/{}  {:.2?}  {:?} {:?}  -- {}", if ok { "PASS" } else { "FAIL" }, k, SEEDS.len(), starts.iter().map(|s| s.1).collect::<Vec<_>>(), r.neurons, r.expect, r.source);
    }
    println!("rows passed {rows_ok}/{}  (seed-level {total}/{})", ROWS.len(), ROWS.len() * SEEDS.len());
}
