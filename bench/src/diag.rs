//! Read-only movement/food diagnosis: `bench diag [out_dir]`. Measures the shipped model, changes nothing.
//!
//! Every quantity is taken from the public state of `World`, sampled at 20 Hz for 120 s after a
//! 60 s settle. Phases come from the Fourier component at the dominant frequency.

use celegan_core::body::NSEG;
use celegan_core::connectome::{Connectome, N_NEURONS};
use celegan_core::world::{World, WorldParams};
use rayon::prelude::*;
use std::collections::HashMap;
use std::f32::consts::{PI, TAU};
use std::fmt::Write as _;

const DT: f32 = 0.25;
const SAMPLE_S: f32 = 0.05;
const SETTLE_S: f32 = 60.0;
const RUN_S: f32 = 120.0;
const FOOD: (f32, f32) = (1.0, 1.7);

/// Default half-activation; recorded voltages are shifted so this is every neuron's midpoint.
const V_HALF: f32 = -40.0;

type Series = Vec<f32>;

struct Rec {
    v: Vec<Series>,      // per neuron
    curv: Vec<Series>,   // per segment, body curvature
    muscle: Vec<Series>, // per segment, dorsal - ventral activation (before any head shaping)
    drive: Vec<Series>,  // per segment, curvature target actually sent to the body
    center: Vec<(f32, f32)>,
    head: Vec<(f32, f32)>,
    reversals: f32,
}

fn advance(w: &mut World, secs: f32) {
    for _ in 0..(secs * 1000.0 / DT).round() as usize {
        w.step(DT);
    }
}

fn record(w: &mut World, secs: f32) -> Rec {
    let mut r = Rec {
        v: vec![vec![]; N_NEURONS],
        curv: vec![vec![]; NSEG],
        muscle: vec![vec![]; NSEG],
        drive: vec![vec![]; NSEG],
        center: vec![],
        head: vec![],
        reversals: 0.0,
    };
    let rev0 = w.metrics_vector()[6];
    for _ in 0..(secs / SAMPLE_S).round() as usize {
        advance(w, SAMPLE_S);
        for i in 0..N_NEURONS {
            r.v[i].push(w.v()[i] - w.vh()[i] + V_HALF); // on the global scale `act` expects
        }
        let c = w.body().curvature();
        for k in 0..NSEG {
            r.curv[k].push(c[k]);
            r.muscle[k].push(w.muscle()[2 * k] - w.muscle()[2 * k + 1]);
            r.drive[k].push(w.drive()[k]);
        }
        r.center.push(w.body().center());
        r.head.push(w.body().head());
    }
    r.reversals = w.metrics_vector()[6] - rev0;
    r
}

fn mean(x: &[f32]) -> f32 {
    x.iter().sum::<f32>() / x.len().max(1) as f32
}
fn sd(x: &[f32]) -> f32 {
    let m = mean(x);
    (x.iter().map(|a| (a - m) * (a - m)).sum::<f32>() / x.len().max(1) as f32).sqrt()
}
fn corr(a: &[f32], b: &[f32]) -> f32 {
    let (ma, mb) = (mean(a), mean(b));
    a.iter().zip(b).map(|(x, y)| (x - ma) * (y - mb)).sum::<f32>() / a.len() as f32 / (sd(a) * sd(b)).max(1e-12)
}
fn act(v: &[f32], p: &WorldParams) -> Series {
    v.iter().map(|x| 1.0 / (1.0 + (-(x - p.net.v_half) / p.net.v_width).exp())).collect()
}

/// Amplitude-scaled Fourier coefficient of the mean-subtracted series at `f` Hz.
fn coef(x: &[f32], f: f32) -> (f32, f32) {
    let m = mean(x);
    let (mut re, mut im) = (0.0f64, 0.0f64);
    for (i, a) in x.iter().enumerate() {
        let ph = (TAU * f * i as f32 * SAMPLE_S) as f64;
        re += (a - m) as f64 * ph.cos();
        im -= (a - m) as f64 * ph.sin();
    }
    let n = 2.0 / x.len() as f64;
    ((re * n) as f32, (im * n) as f32)
}

/// Dominant frequency of a set of series (summed power) and the share of variance within 0.05 Hz of it.
fn dominant(xs: &[Series]) -> (f32, f32) {
    let step = 1.0 / RUN_S;
    let pw: Vec<(f32, f32)> = (6..(3.0 / step) as usize)
        .map(|i| {
            let f = i as f32 * step;
            (f, xs.iter().map(|x| { let c = coef(x, f); c.0 * c.0 + c.1 * c.1 }).sum::<f32>())
        })
        .collect();
    let best = pw.iter().cloned().fold((0.0, 0.0), |a, b| if b.1 > a.1 { b } else { a });
    let near: f32 = pw.iter().filter(|p| (p.0 - best.0).abs() <= 0.05).map(|p| p.1).sum::<f32>() * 0.5;
    let var: f32 = xs.iter().map(|x| sd(x) * sd(x)).sum();
    (best.0, near / var.max(1e-12))
}

/// Travelling-wave fit along the body at frequency `f`. Returns (wavelength BL, signed; + is head to
/// tail), and phase consistency 0..1 (1 = every neighbour pair has the same phase step).
fn wave(pos: &[f32], xs: &[Series], f: f32) -> (f32, f32) {
    let c: Vec<_> = xs.iter().map(|x| coef(x, f)).collect();
    let (mut re, mut im, mut w, mut dx) = (0.0f32, 0.0f32, 0.0f32, 0.0f32);
    for k in 1..c.len() {
        let (a, b) = (c[k - 1], c[k]);
        let (r, i) = (b.0 * a.0 + b.1 * a.1, b.1 * a.0 - b.0 * a.1);
        re += r;
        im += i;
        let m = r.hypot(i);
        w += m;
        dx += m * (pos[k] - pos[k - 1]);
    }
    let slope = -im.atan2(re) / (dx / w.max(1e-12)).max(1e-6); // rad per segment, + head to tail
    (TAU / slope / NSEG as f32, re.hypot(im) / w.max(1e-12))
}

fn members(names: &[String], classes: &[&str]) -> Vec<usize> {
    names
        .iter()
        .enumerate()
        .filter(|(_, n)| {
            classes.iter().any(|c| n.strip_prefix(c).is_some_and(|r| ["", "L", "R", "D", "V", "DL", "DR", "VL", "VR"].contains(&r) || r.chars().all(|x| x.is_ascii_digit())))
        })
        .map(|(i, _)| i)
        .collect()
}

/// Mean signed speed along the body axis over 1 s steps, and heading change per second (deg, sd).
fn motion(r: &Rec) -> (f32, f32, f32) {
    let k = (1.0 / SAMPLE_S) as usize;
    let mut sp = vec![];
    let mut head = vec![];
    for i in (k..r.center.len()).step_by(k) {
        let (a, b, h) = (r.center[i - k], r.center[i], r.head[i]);
        let (ux, uy) = (h.0 - b.0, h.1 - b.1);
        sp.push(((b.0 - a.0) * ux + (b.1 - a.1) * uy) / ux.hypot(uy).max(1e-6));
    }
    // heading of travel over 5 s, about one and a half undulations
    let q = 5 * k;
    for i in (q..r.center.len()).step_by(q) {
        let (a, b) = (r.center[i - q], r.center[i]);
        head.push((b.1 - a.1).atan2(b.0 - a.0));
    }
    let turns: Vec<f32> = head.windows(2).map(|w| ((w[1] - w[0] + 3.0 * PI).rem_euclid(TAU) - PI).to_degrees()).collect();
    let sharp = turns.iter().filter(|t| t.abs() > 60.0).count() as f32;
    (mean(&sp), sd(&turns), sharp)
}

pub fn run(out_dir: Option<&str>) {
    let wp = WorldParams::default();
    let c = Connectome::embedded();
    let names = c.names.clone();
    let mut seg: HashMap<usize, (f32, f32)> = HashMap::new();
    for e in &c.nmj {
        let a = seg.entry(e.neuron as usize).or_insert((0.0, 0.0));
        a.0 += e.w;
        a.1 += e.w * (e.muscle / 2) as f32;
    }
    let inh = c.sign.iter().filter(|s| **s < 0).count();
    println!("signs: {inh} neurons inhibitory (GABA set), {} assumed excitatory", N_NEURONS - inh);

    let seeds = [1u64, 2, 3];
    let recs: Vec<Rec> = seeds
        .par_iter()
        .map(|&s| {
            let mut w = World::new(s);
            advance(&mut w, SETTLE_S);
            record(&mut w, RUN_S)
        })
        .collect();

    println!("\n== A. neuron activity, no food, 120 s after 60 s settle (activation 0..1) ==");
    println!("{:<6}{:>5} {:>7} {:>7} {:>7} {:>9} {:>8} {:>8} {:>8}", "class", "seed", "meanV", "meanAct", "sdAct", "t>0.9 %", "t<0.1 %", "peak Hz", "peak shr");
    for cl in ["DB", "VB", "DA", "VA", "AVB", "AVA", "AWA", "AWC", "ASE", "DD", "VD", "SMD", "RMD", "SMB", "RIM", "PVC", "AVD", "AVE"] {
        let ix = members(&names, &[cl]);
        for (r, s) in recs.iter().zip(seeds) {
            let a: Vec<Series> = ix.iter().map(|&i| act(&r.v[i], &wp)).collect();
            let all: Vec<f32> = a.iter().flatten().cloned().collect();
            let frac = |f: &dyn Fn(f32) -> bool| 100.0 * all.iter().filter(|x| f(**x)).count() as f32 / all.len() as f32;
            let (hz, sh) = dominant(&a);
            println!(
                "{cl:<6}{s:>5} {:>7.1} {:>7.3} {:>7.4} {:>9.1} {:>8.1} {:>8.2} {:>8.2}",
                mean(&ix.iter().map(|&i| mean(&r.v[i])).collect::<Vec<_>>()), mean(&all),
                mean(&a.iter().map(|x| sd(x)).collect::<Vec<_>>()), frac(&|x| x > 0.9), frac(&|x| x < 0.1), hz, sh
            );
        }
    }

    println!("\n== B. travelling wave (wavelength in body lengths, + = head to tail; consistency 1 = perfect) ==");
    let pos_seg: Vec<f32> = (0..NSEG).map(|k| k as f32).collect();
    for (r, s) in recs.iter().zip(seeds) {
        let (f, sh) = dominant(&r.curv);
        let mut line = format!("seed {s}: body {f:.3} Hz (share {sh:.2})");
        let part = |xs: &[Series], a: usize, b: usize| wave(&pos_seg[a..b], &xs[a..b], f);
        for (n, xs) in [("curvature", &r.curv), ("raw muscle D-V", &r.muscle)] {
            let (all, hd, bd) = (part(xs, 0, NSEG), part(xs, 0, 9), part(xs, 9, NSEG));
            let _ = write!(line, "\n   {n:<15} whole {:+.2} ({:.2}) | seg 0-8 {:+.2} ({:.2}) | seg 9-23 {:+.2} ({:.2})", all.0, all.1, hd.0, hd.1, bd.0, bd.1);
        }
        for cl in ["DB", "VB", "DA", "VA"] {
            let mut ix: Vec<(f32, usize)> = members(&names, &[cl]).into_iter().filter_map(|i| seg.get(&i).map(|&(w, ws)| (ws / w, i))).collect();
            ix.sort_by(|a, b| a.0.total_cmp(&b.0));
            let p: Vec<f32> = ix.iter().map(|x| x.0).collect();
            let a: Vec<Series> = ix.iter().map(|x| act(&r.v[x.1], &wp)).collect();
            let q = wave(&p, &a, f);
            let _ = write!(line, "\n   {cl:<15} {:+.2} ({:.2})  sdAct by neuron:", q.0, q.1);
            for (x, y) in ix.iter().zip(&a) {
                let _ = write!(line, " {}@{:.0}={:.3}", names[x.1], x.0, sd(y));
            }
        }
        println!("{line}");
        for (n, xs) in [("curvature amp", &r.curv), ("raw D-V amp", &r.muscle), ("raw D-V mean", &r.muscle), ("drive amp", &r.drive)] {
            let v: Vec<String> = xs.iter().map(|x| format!("{:.2}", if n.ends_with("mean") { mean(x) } else { let q = coef(x, f); q.0.hypot(q.1) })).collect();
            println!("   {n:<14} {}", v.join(" "));
        }
        let (spd, turn, sharp) = motion(r);
        let lam = part(&r.curv, 0, NSEG).0;
        println!("   speed {spd:+.3} BL/s, wave speed f*lambda {:+.3}, ratio {:.2} | heading change per 5 s sd {turn:.1} deg, >60 deg turns {sharp}, reversals {}", f * lam, spd / (f * lam), r.reversals);
    }

    println!("\n== C. forward/backward command overlap ==");
    for (r, s) in recs.iter().zip(seeds) {
        let g = |cl: &str| {
            let a: Vec<Series> = members(&names, &[cl]).iter().map(|&i| act(&r.v[i], &wp)).collect();
            (0..a[0].len()).map(|t| a.iter().map(|x| x[t]).sum::<f32>() / a.len() as f32).collect::<Series>()
        };
        let (f, b, db, da) = (g("AVB"), g("AVA"), [g("DB"), g("VB")], [g("DA"), g("VA")]);
        let both = f.iter().zip(&b).filter(|(x, y)| **x > 0.5 && **y > 0.5).count() as f32 / f.len() as f32;
        println!("seed {s}: AVB act {:.3}, AVA act {:.3}, both > 0.5 {:.0}% of time, corr {:+.2} | B-type mean {:.3}, A-type mean {:.3}",
            mean(&f), mean(&b), 100.0 * both, corr(&f, &b), 0.5 * (mean(&db[0]) + mean(&db[1])), 0.5 * (mean(&da[0]) + mean(&da[1])));
    }

    println!("\n== D. food signal, layer by layer: same seed with food vs a food-blind twin (chemo_gain 0), first 10 s after the drop ==");
    let layers: [(&str, &[&str]); 9] = [
        ("ASE", &["ASE"]), ("AWA", &["AWA"]), ("AWC", &["AWC"]), ("AIY/AIA/AIB/AIZ", &["AIY", "AIA", "AIB", "AIZ"]), ("RIA/RIB/RIM", &["RIA", "RIB", "RIM"]),
        ("SMB/SMD/RMD", &["SMB", "SMD", "RMD"]), ("AVA", &["AVA"]), ("AVB", &["AVB"]), ("DB/VB/DA/VA", &["DB", "VB", "DA", "VA"]),
    ];
    let pairs: Vec<(Rec, Rec)> = seeds
        .par_iter()
        .map(|&s| {
            let go = |gain: f32| {
                let mut w = World::new(s);
                advance(&mut w, SETTLE_S);
                let mut p = w.params();
                p.chemo_gain = gain;
                w.set_params(&p);
                let h = w.body().head();
                w.set_food(h.0 + FOOD.0, h.1 + FOOD.1, true);
                record(&mut w, 10.0)
            };
            (go(wp.chemo_gain), go(0.0))
        })
        .collect();
    println!("{:<18}{:>14}{:>14}{:>16}", "layer", "rms dV (mV)", "max dV (mV)", "rms d(act)");
    for (n, cl) in layers {
        let ix = members(&names, cl);
        let (mut e, mut m, mut ea, mut k) = (0.0f32, 0.0f32, 0.0f32, 0.0f32);
        for (a, b) in &pairs {
            for &i in &ix {
                let (x, y) = (act(&a.v[i], &wp), act(&b.v[i], &wp));
                for t in 0..x.len() {
                    let d = a.v[i][t] - b.v[i][t];
                    e += d * d;
                    m = m.max(d.abs());
                    ea += (x[t] - y[t]).powi(2);
                    k += 1.0;
                }
            }
        }
        println!("{n:<18}{:>14.4}{:>14.4}{:>16.6}", (e / k).sqrt(), m, (ea / k).sqrt());
    }
    let dc: f32 = pairs.iter().map(|(a, b)| (0..NSEG).map(|k| a.curv[k].iter().zip(&b.curv[k]).map(|(x, y)| (x - y) * (x - y)).sum::<f32>()).sum::<f32>()).sum::<f32>();
    println!("body curvature     rms difference {:.4} per BL (gait amplitude is in table B)", (dc / (3.0 * NSEG as f32 * 200.0)).sqrt());

    println!("\n== E. does sensing food change where the worm goes? 180 s, food 1.97 BL away, 16 seeds ==");
    for (label, gain) in [("shipped", wp.chemo_gain), ("food-blind", 0.0)] {
        let r: Vec<(f32, f32, f32)> = (1..=16u64)
            .into_par_iter()
            .map(|s| {
                let mut p = wp;
                p.chemo_gain = gain;
                let mut w = World::with_params(s, p);
                w.set_food(FOOD.0, FOOD.1, true);
                let (mut best, mut near, mut n) = (f32::MAX, 0.0, 0.0);
                for _ in 0..1800 {
                    advance(&mut w, 0.1);
                    let h = w.body().head();
                    let d = (h.0 - FOOD.0).hypot(h.1 - FOOD.1);
                    best = best.min(d);
                    near += (d < 1.0) as u8 as f32;
                    n += 1.0;
                }
                let h = w.body().head();
                (best, (h.0 - FOOD.0).hypot(h.1 - FOOD.1), near / n)
            })
            .collect();
        let col = |f: fn(&(f32, f32, f32)) -> f32| r.iter().map(f).collect::<Vec<_>>();
        println!("{label:<11} closest {:.2} BL (reached <0.32 BL: {}/16) | final distance {:.2} BL | time within 1 BL {:.0}%",
            mean(&col(|x| x.0)), r.iter().filter(|x| x.0 < 0.32).count(), mean(&col(|x| x.1)), 100.0 * mean(&col(|x| x.2)));
    }

    if let Some(dir) = out_dir {
        std::fs::create_dir_all(dir).expect("out dir");
        let ix = members(&names, &["DB", "VB", "DA", "VA", "AVB", "AVA", "AWA", "AWC", "ASE"]);
        for (r, s) in recs.iter().zip(seeds) {
            let mut o = String::from("t_s");
            for &i in &ix {
                let _ = write!(o, ",{}_mV", names[i]);
            }
            for k in 0..NSEG {
                let _ = write!(o, ",curv{k}");
            }
            o.push('\n');
            for t in 0..r.center.len() {
                let _ = write!(o, "{:.2}", (t + 1) as f32 * SAMPLE_S);
                for &i in &ix {
                    let _ = write!(o, ",{:.3}", r.v[i][t]);
                }
                for k in 0..NSEG {
                    let _ = write!(o, ",{:.3}", r.curv[k][t]);
                }
                o.push('\n');
            }
            std::fs::write(format!("{dir}/activity_seed{s}.csv"), o).expect("write csv");
        }
        println!("\nwrote per-neuron time series to {dir}");
    }
}

/// Hypothesis test: is the saturation caused by the signs, or by synapses that are too strong?
/// `bench signs <file with "PRE POST" inhibitory edges>`; every arm keeps all other parameters.
pub fn signs(path: &str) {
    let txt = std::fs::read_to_string(path).expect("edge list");
    let c = Connectome::embedded();
    let edges: Vec<(usize, usize)> = txt.lines().filter_map(|l| l.split_once(' ')).map(|(a, b)| (c.index_of(a).unwrap(), c.index_of(b.trim()).unwrap())).collect();
    let arms: Vec<(bool, f32)> = [false, true].iter().flat_map(|&s| [1.0f32, 0.5, 0.25, 0.1, 0.05].map(|k| (s, k))).collect();
    println!("{:<10}{:>6} |{:>6}{:>6}{:>6} |{:>6}{:>6} |{:>9}{:>9}{:>9}{:>9} |{:>6}{:>7}{:>7}", "signs", "chem x", ">0.9", "<0.1", "mid", "AVB", "AVA", "d AWA", "d inter", "d SMB/D", "d AV", "Hz", "wl", "speed");
    let rows: Vec<String> = arms
        .par_iter()
        .map(|&(rec, k)| {
            let mut wp = WorldParams::default();
            wp.net.chem_scale *= k;
            let go = |gain: f32| {
                let mut p = wp;
                p.chemo_gain = gain;
                let mut w = World::with_params(1, p);
                if rec {
                    for &(a, b) in &edges {
                        assert!(w.override_edge(a, b, true, 1.0));
                    }
                }
                advance(&mut w, 40.0);
                let h = w.body().head();
                w.set_food(h.0 + FOOD.0, h.1 + FOOD.1, true);
                let r = record(&mut w, 15.0);
                let m = (w.metrics().gait_hz(), w.metrics().wavelength_bl(), w.metrics().speed_bl_s());
                (r, m)
            };
            let ((a, m), (b, _)) = (go(wp.chemo_gain), go(0.0));
            let on: Vec<f32> = a.v.iter().map(|v| mean(&act(v, &wp))).collect();
            let (hi, lo) = (on.iter().filter(|x| **x > 0.9).count(), on.iter().filter(|x| **x < 0.1).count());
            let g = |cl: &[&str]| { let ix = members(&c.names, cl); ix.iter().map(|&i| on[i]).sum::<f32>() / ix.len() as f32 };
            let d = |cl: &[&str]| {
                let ix = members(&c.names, cl);
                let s: f32 = ix.iter().map(|&i| act(&a.v[i], &wp).iter().zip(act(&b.v[i], &wp)).map(|(x, y)| (x - y).powi(2)).sum::<f32>()).sum();
                (s / (ix.len() * a.v[0].len()) as f32).sqrt()
            };
            format!("{:<10}{k:>6} |{hi:>6}{lo:>6}{:>6} |{:>6.2}{:>6.2} |{:>9.5}{:>9.5}{:>9.5}{:>9.5} |{:>6.2}{:>7.2}{:>+7.2}",
                if rec { "receptor" } else { "shipped" }, N_NEURONS - hi - lo, g(&["AVB"]), g(&["AVA"]),
                d(&["AWA"]), d(&["AIY", "AIA", "AIB", "AIZ"]), d(&["SMB", "SMD"]), d(&["AVA", "AVB"]), m.0, m.1, m.2)
        })
        .collect();
    rows.iter().for_each(|r| println!("{r}"));
}

/// Can the command neurons switch direction once the network is off its ceiling? Sweeps synapse gains.
pub fn command() {
    let mut arms = vec![];
    for chem in [0.15f32, 0.2, 0.25, 0.3, 0.4, 1.0] {
        for gap in [0.25f32, 0.5, 1.0] {
            for mutual in [2.0f32, 7.7, 25.0, 80.0] {
                arms.push((chem, gap, mutual));
            }
        }
    }
    // net progress along the body axis: (total, worst 3 s window)
    let watch = |w: &mut World, secs: f32| {
        let (mut last, mut p, mut hist) = (w.body().center(), 0.0f32, vec![0.0f32]);
        for _ in 0..(secs * 10.0) as usize {
            advance(w, 0.1);
            let (c, h) = (w.body().center(), w.body().head());
            let (ux, uy) = (h.0 - c.0, h.1 - c.1);
            p += ((c.0 - last.0) * ux + (c.1 - last.1) * uy) / ux.hypot(uy).max(1e-6);
            last = c;
            hist.push(p);
        }
        (p, (30..hist.len()).map(|k| hist[k] - hist[k - 30]).fold(f32::MAX, f32::min))
    };
    let mut rows: Vec<(f32, String)> = arms
        .par_iter()
        .map(|&(chem, gap, mutual)| {
            let mut p = WorldParams::default();
            p.net.chem_scale *= chem;
            p.net.gap_scale *= gap;
            p.cmd_mutual = mutual;
            let ready = |ablate: &[&str]| {
                let mut w = World::with_params(1, p);
                for n in ablate {
                    let i = w.neuron_index(n).unwrap();
                    w.ablate(i);
                }
                advance(&mut w, 40.0);
                w
            };
            let ava = |w: &World| act(&[w.v()[w.neuron_index("AVAL").unwrap()], w.v()[w.neuron_index("AVBL").unwrap()]], &p);
            let mut w = ready(&[]);
            let base = ava(&w);
            let (hz, wl) = (w.metrics().gait_hz(), w.metrics().wavelength_bl());
            let quiet = watch(&mut w, 10.0);
            let fire = |ns: &[&str]| {
                let mut w = ready(&[]);
                for n in ns {
                    let i = w.neuron_index(n).unwrap();
                    w.stimulate(i);
                }
                advance(&mut w, 0.3);
                let on = ava(&w);
                (watch(&mut w, 10.0).1, on)
            };
            let (a, on) = fire(&["AVAL", "AVAR"]);
            let (t, _) = fire(&["ALML", "ALMR"]);
            let abl = watch(&mut ready(&["AVBL", "AVBR"]), 10.0).0;
            (a, format!("{chem:>5}{gap:>6}{mutual:>6} |{:>6.2}{:>6.2} |{hz:>6.2}{wl:>6.2}{:>7.2} |{:>6.2}{:>6.2}{a:>8.2} |{t:>8.2} |{:>8.2}", base[0], base[1], quiet.0 / 10.0, on[0], on[1], abl / quiet.0))
        })
        .collect();
    rows.sort_by(|x, y| x.0.total_cmp(&y.0));
    println!("sorted by the worst 3 s window after firing AVA (a reversal needs < -0.10 BL)");
    println!("{:>5}{:>6}{:>6} |{:>6}{:>6} |{:>6}{:>6}{:>7} |{:>6}{:>6}{:>8} |{:>8} |{:>8}", "chem", "gap", "mut", "AVA", "AVB", "Hz", "wl", "speed", "AVA*", "AVB*", "fireAVA", "fireALM", "noAVB/x");
    rows.iter().take(24).for_each(|r| println!("{}", r.1));
    println!("reversals after firing AVA: {} of {} arms", rows.iter().filter(|r| r.0 < -0.1).count(), rows.len());
}

/// Hold AVA (or AVB) on for 8 s and watch each motor class: is the motor layer listening?
/// `g_plat 0` removes the intrinsic oscillator; `proprio 0` removes body feedback.
pub fn hold() {
    let c = Connectome::embedded();
    println!("{:<34}{:<8}|{:>6}{:>6} |{:>12}{:>12}{:>12}{:>12} |{:>8}", "arm", "held", "AVA", "AVB", "DA act/sd", "VA act/sd", "DB act/sd", "VB act/sd", "BL/s");
    let arms: [(&str, f32, f32, f32, &[(&str, f32)]); 5] = [
        ("shipped", 1.0, 1.0, 7.7, &[]),
        ("chem .4 gap .25 mutual 80", 0.4, 0.25, 80.0, &[]),
        ("same, half plateau", 0.4, 0.25, 80.0, &[("g_plat", 0.38)]),
        ("same, no intrinsic oscillator", 0.4, 0.25, 80.0, &[("g_plat", 0.0)]),
        ("same, no body feedback", 0.4, 0.25, 80.0, &[("proprio_gain", 0.0)]),
    ];
    let jobs: Vec<_> = arms.iter().flat_map(|a| [("none", None), ("AVA", Some(["AVAL", "AVAR"])), ("AVB", Some(["AVBL", "AVBR"]))].map(|h| (a, h))).collect();
    let rows: Vec<String> = jobs
        .par_iter()
        .map(|(a, h)| {
            let mut p = WorldParams::default();
            p.net.chem_scale *= a.1;
            p.net.gap_scale *= a.2;
            p.cmd_mutual = a.3;
            for (k, v) in a.4 {
                assert!(p.set(k, *v));
            }
            let mut w = World::with_params(1, p);
            advance(&mut w, 40.0);
            let mut r = Rec { v: vec![vec![]; N_NEURONS], curv: vec![], muscle: vec![], drive: vec![], center: vec![], head: vec![], reversals: 0.0 };
            for t in 0..160 {
                if let Some(ns) = h.1 {
                    for n in ns {
                        let i = w.neuron_index(n).unwrap();
                        w.stimulate(i);
                    }
                }
                advance(&mut w, SAMPLE_S);
                if t >= 40 {
                    for i in 0..N_NEURONS {
                        r.v[i].push(w.v()[i]);
                    }
                    r.center.push(w.body().center());
                    r.head.push(w.body().head());
                }
            }
            let g = |cl: &str| {
                let x: Vec<Series> = members(&c.names, &[cl]).iter().map(|&i| act(&r.v[i], &p)).collect();
                (mean(&x.iter().map(|q| mean(q)).collect::<Vec<_>>()), mean(&x.iter().map(|q| sd(q)).collect::<Vec<_>>()))
            };
            let f = |cl: &str| { let q = g(cl); format!("{:.2}/{:.2}", q.0, q.1) };
            format!("{:<34}{:<8}|{:>6.2}{:>6.2} |{:>12}{:>12}{:>12}{:>12} |{:>+8.2}", a.0, h.0, g("AVA").0, g("AVB").0, f("DA"), f("VA"), f("DB"), f("VB"), motion(&r).0)
        })
        .collect();
    rows.iter().for_each(|r| println!("{r}"));
}

/// Evolution search for a regime where the command neurons own the rhythm, head script off: crawl forward
/// untouched, back up while AVA is held on, crawl forward again. `bench regime <gens> <pop> <seed> <out>`.
/// Holding AVA is calibration, so literature row 1 is NOT an independent check of the result.
pub fn regime(gens: usize, pop: usize, seed: u64, path: &str) {
    use celegan_core::neurons::Rng;
    const SPACE: [(&str, f32, f32); 13] = [
        ("motor_offset", 1.0, 25.0), ("chem_scale", 0.008, 0.04), ("gap_scale", 0.003, 0.1), ("cmd_out", 0.5, 60.0), ("g_plat", 0.05, 1.5), ("g_adapt", 0.2, 3.0),
        ("tau_adapt", 400.0, 5000.0), ("proprio_gain", 0.3, 8.0), ("proprio_lag", 0.2, 5.0), ("bias_avb", 0.1, 10.0), ("cmd_mutual", 0.5, 30.0), ("muscle_gain", 1.0, 10.0),
        ("muscle_tau_ms", 50.0, 500.0),
    ];
    let c = Connectome::embedded();
    let (am, bm) = (members(&c.names, &["DA", "VA"]), members(&c.names, &["DB", "VB"]));
    let pos: Vec<f32> = (6..NSEG).map(|x| x as f32).collect();
    // phase result: speed, A activation, B activation, Hz, wavelength (+ head to tail), curvature sd
    let run = |p: WorldParams, k: u64| -> [[f32; 6]; 3] {
        let mut w = kicked(p, k);
        w.shortcuts.head_wave = 0.0;
        let ava = ["AVAL", "AVAR"].map(|x| w.neuron_index(x).unwrap());
        advance(&mut w, 15.0);
        [(false, 0.0f32), (true, 3.0), (false, 3.0)].map(|(hold, skip)| {
            let (mut v, mut curv) = (vec![vec![]; N_NEURONS], vec![vec![]; NSEG]);
            let (mut ce, mut he) = (vec![], vec![]);
            for t in 0..((skip + 10.0) / SAMPLE_S) as usize {
                if hold {
                    ava.iter().for_each(|&i| w.stimulate(i));
                }
                advance(&mut w, SAMPLE_S);
                if t as f32 * SAMPLE_S >= skip {
                    for &i in am.iter().chain(&bm) {
                        v[i].push(w.v()[i] - w.vh()[i] + V_HALF);
                    }
                    w.body().curvature().iter().enumerate().for_each(|(k, x)| curv[k].push(*x));
                    ce.push(w.body().center());
                    he.push(w.body().head());
                }
            }
            let g = |ix: &[usize]| mean(&ix.iter().map(|&i| mean(&act(&v[i], &p))).collect::<Vec<_>>());
            let sp = mean(&celegan_core::events::axial_speed(&ce, &he, SAMPLE_S));
            let mut f = (0.0f32, 0.0f32);
            for q in 2..24 {
                let hz = q as f32 * 0.05;
                let e = curv[6..].iter().map(|x| { let z = coef(x, hz); z.0 * z.0 + z.1 * z.1 }).sum::<f32>();
                if e > f.1 {
                    f = (hz, e);
                }
            }
            let wl = wave(&pos, &curv[6..], f.0.max(0.1)).0;
            [sp, g(&am), g(&bm), f.0, wl, mean(&curv[8..18].iter().map(|x| sd(x)).collect::<Vec<_>>())]
        })
    };
    let cost = |r: &[[f32; 6]; 3]| {
        let z = |x: f32, t: f32| ((x - t) / 0.06).abs().min(6.0);
        let wn = |x: f32, s: f32| 6.0 * (s * 0.65 / x - 1.0).abs().min(2.0); // wave number relative to 0.65 BL
        let hz = |x: f32| 2.0 * (x.max(0.03) / 0.3).ln().abs().min(2.0);
        let sel = |on: f32, off: f32| 3.0 * (0.5 - (on - off) / (on + off + 0.02)).max(0.0);
        z(r[0][0], 0.15) + 1.5 * z(r[1][0], -0.15) + z(r[2][0], 0.15)
            + wn(r[0][4], 1.0) + wn(r[1][4], -1.0) + hz(r[0][3]) + 0.5 * hz(r[1][3])
            + sel(r[0][2], r[0][1]) + sel(r[1][1], r[1][2])
            + r.iter().map(|q| (2.5 - q[5]).max(0.0) + (q[5] - 6.0).max(0.0)).sum::<f32>()
    };
    let ok = |r: &[[f32; 6]; 3]| r[0][0] > 0.05 && r[1][0] < -0.05 && r[2][0] > 0.05;
    let make = |x: &[f32]| {
        let mut p = WorldParams::default();
        p.set("homeo", 1.0);
        for ((k, lo, hi), u) in SPACE.iter().zip(x) {
            assert!(p.set(k, (lo.ln() + u * (hi / lo).ln()).exp()));
        }
        p
    };
    let mut rng = Rng::new(seed);
    let d = SPACE.len();
    let (mut mu, mut sg) = (vec![0.5f32; d], vec![0.3f32; d]);
    let mut best: Option<(f32, Vec<f32>)> = None;
    for gen in 0..gens {
        let n = if gen == 0 { pop * 4 } else { pop };
        let xs: Vec<Vec<f32>> = (0..n)
            .map(|i| match &best {
                Some(b) if i == 0 => b.1.clone(),
                // half the first generation starts near the old model's gait, which already had a decent wave
                _ if gen == 0 && i % 2 == 0 => {
                    let old = WorldParams::default();
                    SPACE.iter().map(|(k, lo, hi)| {
                        if ["motor_offset", "chem_scale", "gap_scale", "cmd_out", "bias_avb", "cmd_mutual"].contains(k) { return rng.uniform(); }
                        ((old.get(k).unwrap() / lo).ln() / (hi / lo).ln() + 0.12 * rng.normal()).clamp(0.0, 1.0)
                    }).collect()
                }
                _ if gen == 0 => (0..d).map(|_| rng.uniform()).collect(),
                _ => (0..d).map(|k| (mu[k] + sg[k] * rng.normal()).clamp(0.0, 1.0)).collect(),
            })
            .collect();
        let mut s: Vec<_> = xs
            .into_par_iter()
            .map(|x| {
                let a = run(make(&x), 1);
                // a hopeless first start is not worth a second one
                let r = [a, if cost(&a) < 26.0 { run(make(&x), 2) } else { a }];
                let q = [cost(&r[0]), cost(&r[1])];
                let v = 0.5 * q[0].max(q[1]) + 0.25 * (q[0] + q[1]);
                (if v.is_finite() { v } else { 1e6 }, x, r)
            })
            .collect();
        s.sort_by(|a, b| a.0.total_cmp(&b.0));
        let el = (pop / 5).max(4);
        for k in 0..d {
            let m = s[..el].iter().map(|q| q.1[k]).sum::<f32>() / el as f32;
            let v = s[..el].iter().map(|q| (q.1[k] - m).powi(2)).sum::<f32>() / el as f32;
            mu[k] = m;
            sg[k] = (0.3 * sg[k] + 0.7 * v.sqrt() * 1.2).max(0.015);
        }
        let r = &s[0].2[0];
        println!("gen {gen:2} cost {:6.2} both-starts-ok {:3}/{n} | fwd {:+.2} {:.2}Hz wl {:+.2} A {:.2} B {:.2} | AVA {:+.2} {:.2}Hz wl {:+.2} A {:.2} B {:.2} | after {:+.2}",
            s[0].0, s.iter().filter(|q| ok(&q.2[0]) && ok(&q.2[1])).count(), r[0][0], r[0][3], r[0][4], r[0][1], r[0][2], r[1][0], r[1][3], r[1][4], r[1][1], r[1][2], r[2][0]);
        best = Some((s[0].0, s[0].1.clone()));
        std::fs::write(path, make(&s[0].1).to_flat()).expect("write");
    }
    let p = make(&best.unwrap().1);
    let new: Vec<_> = (11..=26u64).into_par_iter().map(|k| run(p, k)).collect();
    println!("best on 16 starts never used in the search: forward/reverse/forward in {}/16", new.iter().filter(|r| ok(r)).count());
    println!("{}", p.to_flat());
}

/// Start-state variation: the noise barely matters, so replicate by kicking random neurons at t = 0.
fn kicked(p: WorldParams, k: u64) -> World {
    let mut rng = celegan_core::neurons::Rng::new(1000 + k);
    let mut w = World::with_params(k, p);
    // SWITCH=1 turns the labelled direction-switch shortcut on for any diagnostic
    if let Some(d) = std::env::var("SWITCH").ok().and_then(|v| v.parse().ok()) { w.shortcuts.mirror = d; }
    for _ in 0..25 {
        w.stimulate(rng.next_u64() as usize % N_NEURONS);
    }
    w
}

/// Is the travelling wave made by the network, or imposed by the scripted head?
pub fn script() {
    println!("mean over 4 different starts, 30 s after a 60 s settle; wavelength + = head to tail; [n] = starts whose body wave runs head to tail");
    println!("{:>10}{:>9}{:>5}{:>5} |{:>6}{:>7} |{:>7}{:>7}{:>6} |{:>7}{:>7} |{:>7}", "headscript", "direction", "lag", "gap", "Hz", "share", "wl body", "consis", "[n]", "ampHead", "ampBody", "BL/s");
    let mut arms = vec![];
    for (g, d) in [(0.8f32, 1.0f32), (0.8, -1.0), (0.0, 1.0)] {
        for lag in [0.0f32, 0.5, 1.5, 2.4] {
            for gap in [1.0f32, 0.0] {
                arms.push((g, d, lag, gap));
            }
        }
    }
    let rows: Vec<String> = arms
        .par_iter()
        .map(|&(g, d, lag, gap)| {
            let q: Vec<[f32; 7]> = (1..=4u64)
                .into_par_iter()
                .map(|k| {
                    let mut p = WorldParams::default();
                    p.proprio_lag = lag;
                    p.net.gap_scale *= gap;
                    let mut w = kicked(p, k);
                    w.shortcuts.head_wave = g;
                    w.shortcuts.head_dir = d;
                    advance(&mut w, SETTLE_S);
                    let r = record(&mut w, 30.0);
                    let (f, sh) = dominant(&r.curv);
                    let pos: Vec<f32> = (9..NSEG).map(|x| x as f32).collect();
                    let b = wave(&pos, &r.curv[9..], f);
                    let amp = |a: usize, z: usize| mean(&r.curv[a..z].iter().map(|x| sd(x) * 2f32.sqrt()).collect::<Vec<_>>());
                    [f, sh, b.0, b.1, amp(0, 6), amp(9, 18), motion(&r).0]
                })
                .collect();
            let m = |i: usize| mean(&q.iter().map(|x| x[i]).collect::<Vec<_>>());
            // average the wave number, not the wavelength: a near-standing wave has a huge wavelength
            let wl = 1.0 / mean(&q.iter().map(|x| 1.0 / x[2]).collect::<Vec<_>>());
            format!("{g:>10}{:>9}{lag:>5}{gap:>5} |{:>6.2}{:>7.2} |{wl:>+7.2}{:>7.2}{:>4}/4 |{:>7.2}{:>7.2} |{:>+7.2}",
                if g == 0.0 { "-" } else if d > 0.0 { "normal" } else { "flipped" }, m(0), m(1), m(3), q.iter().filter(|x| x[2] > 0.0).count(), m(4), m(5), m(6))
        })
        .collect();
    rows.iter().for_each(|r| println!("{r}"));

    println!("\nfood input size x synapse strength: rms activation difference, sighted minus blind twin, 15 s after the drop, 3 starts");
    println!("{:>8}{:>8} |{:>9}{:>9}{:>9}{:>9}{:>9}", "chemo x", "chem x", "ASE", "AWA", "AIY..", "AVA/AVB", "motor");
    let arms: Vec<(f32, f32)> = [1.0f32, 0.25].iter().flat_map(|&s| [1.0f32, 10.0, 100.0, 1000.0].map(|g| (g, s))).collect();
    let c = Connectome::embedded();
    let rows: Vec<String> = arms
        .par_iter()
        .map(|&(g, s)| {
            let mut p = WorldParams::default();
            p.net.chem_scale *= s;
            let go = |gain: f32, k: u64| {
                let mut q = p;
                q.chemo_gain = gain;
                let mut w = kicked(q, k);
                advance(&mut w, 40.0);
                let h = w.body().head();
                w.set_food(h.0 + FOOD.0, h.1 + FOOD.1, true);
                record(&mut w, 15.0)
            };
            let pairs: Vec<_> = (1..=3u64).map(|k| (go(p.chemo_gain * g, k), go(0.0, k))).collect();
            let d = |cl: &[&str]| {
                let ix = members(&c.names, cl);
                let (mut e, mut n) = (0.0f32, 0.0f32);
                for (a, b) in &pairs {
                    for &i in &ix {
                        for (x, y) in act(&a.v[i], &p).iter().zip(act(&b.v[i], &p)) {
                            e += (x - y).powi(2);
                            n += 1.0;
                        }
                    }
                }
                (e / n).sqrt()
            };
            format!("{g:>8}{s:>8} |{:>9.5}{:>9.5}{:>9.5}{:>9.5}{:>9.5}", d(&["ASE"]), d(&["AWA"]), d(&["AIY", "AIA", "AIB", "AIZ"]), d(&["AVA", "AVB"]), d(&["DB", "VB", "DA", "VA"]))
        })
        .collect();
    rows.iter().for_each(|r| println!("{r}"));
}

/// Food-seeking measured only as sighted minus food-blind twin (same start, same randomly placed lawn).
/// `bench food <params.json> <pairs> <first start>`. Scripted slowing is off; the head script is a parameter.
pub fn food(path: &str, pairs: u64, first: u64, head_script: f32) {
    let base = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    const SECS: usize = 120;
    println!("{pairs} pairs, {SECS} s, lawn 2.5 BL from the head at a random bearing; difference = sighted - blind, mean [95% CI]");
    println!("{:>9} |{:>24} |{:>26} |{:>22}", "gain (pA)", "% of time within 1.5 BL", "distance, last 60 s (BL)", "reversals per min");
    for gain in [5.0f32, 20.0, 80.0] {
        let d: Vec<[f32; 6]> = (first..first + pairs)
            .into_par_iter()
            .map(|k| {
                let bearing = celegan_core::neurons::Rng::new(5000 + k).uniform() * TAU;
                let go = |sighted: bool| {
                    let mut p = base;
                    p.chemo_gain = 0.0;
                    p.chemo_adapt = if sighted { gain } else { 0.0 };
                    let mut w = kicked(p, k);
                    w.shortcuts.feed_slow = 0.0;
                    w.shortcuts.head_wave = head_script;
                    advance(&mut w, 20.0);
                    let h = w.body().head();
                    let f = (h.0 + 2.5 * bearing.cos(), h.1 + 2.5 * bearing.sin());
                    w.set_food(f.0, f.1, true);
                    let (mut ce, mut he) = (vec![], vec![]);
                    for _ in 0..SECS * 10 {
                        advance(&mut w, 0.1);
                        ce.push(w.body().center());
                        he.push(w.body().head());
                    }
                    let dist: Vec<f32> = he.iter().map(|h| (h.0 - f.0).hypot(h.1 - f.1)).collect();
                    let near = 100.0 * dist.iter().filter(|x| **x < 1.5).count() as f32 / dist.len() as f32;
                    let rev = celegan_core::events::reversals(&ce, &he, 0.1).len() as f32 * 60.0 / SECS as f32;
                    [near, mean(&dist[dist.len() / 2..]), rev]
                };
                let (a, b) = (go(true), go(false));
                [a[0], b[0], a[1], b[1], a[2], b[2]]
            })
            .collect();
        let col = |i: usize| {
            let x: Vec<f32> = d.iter().map(|r| r[2 * i] - r[2 * i + 1]).collect();
            // t for a 95% interval, close enough for 8 or more pairs
            let half = (2.0 + 2.8 / (x.len() as f32 - 1.0)) * sd(&x) / (x.len() as f32 - 1.0).sqrt();
            format!("{:.1} vs {:.1}: {:+.1} [{:+.1},{:+.1}]", mean(&d.iter().map(|r| r[2 * i]).collect::<Vec<_>>()), mean(&d.iter().map(|r| r[2 * i + 1]).collect::<Vec<_>>()), mean(&x), mean(&x) - half, mean(&x) + half)
        };
        println!("{gain:>9} | {} | {} | {}", col(0), col(1), col(2));
    }
}

/// One start of a parameter set, head script off: forward 20 s, AVA held 13 s, released 13 s.
/// Per phase: speed, Hz, wave number (1/BL, + head to tail), consistency, curvature amplitude, A and B activation,
/// jerkiness (share of 0.5 s windows moving against the phase's own mean direction).
fn phases(p: WorldParams, k: u64, head_script: f32) -> [[f32; 10]; 3] {
    phases_with(p, k, head_script, |_| {})
}

fn phases_with(p: WorldParams, k: u64, head_script: f32, setup: impl Fn(&mut World)) -> [[f32; 10]; 3] {
    let mut w = kicked(p, k);
    w.shortcuts.head_wave = head_script;
    setup(&mut w);
    let c = Connectome::embedded();
    let (am, bm) = (members(&c.names, &["DA", "VA"]), members(&c.names, &["DB", "VB"]));
    let ava = ["AVAL", "AVAR"].map(|x| w.neuron_index(x).unwrap());
    let avb = ["AVBL", "AVBR"].map(|x| w.neuron_index(x).unwrap());
    let pos: Vec<f32> = (6..NSEG).map(|x| x as f32).collect();
    advance(&mut w, 20.0);
    [(false, 0.0f32, 20.0f32), (true, 3.0, 10.0), (false, 3.0, 10.0)].map(|(hold, skip, secs)| {
        let (mut v, mut curv, mut ce, mut he) = (vec![vec![]; N_NEURONS], vec![vec![]; NSEG], vec![], vec![]);
        for t in 0..((skip + secs) / SAMPLE_S) as usize {
            if hold {
                ava.iter().for_each(|&i| w.stimulate(i));
            }
            advance(&mut w, SAMPLE_S);
            if t as f32 * SAMPLE_S >= skip {
                for &i in am.iter().chain(&bm).chain(&ava).chain(&avb) {
                    v[i].push(w.v()[i] - w.vh()[i] + V_HALF);
                }
                w.body().curvature().iter().enumerate().for_each(|(k, x)| curv[k].push(*x));
                ce.push(w.body().center());
                he.push(w.body().head());
            }
        }
        let g = |ix: &[usize]| mean(&ix.iter().map(|&i| mean(&act(&v[i], &p))).collect::<Vec<_>>());
        let ax = celegan_core::events::axial_speed(&ce, &he, SAMPLE_S);
        let sp = mean(&ax);
        let win: Vec<f32> = ax.chunks(10).map(mean).collect();
        let jerk = win.iter().filter(|x| **x * sp < 0.0).count() as f32 / win.len() as f32;
        let mut f = (0.1f32, 0.0f32);
        for q in 2..40 {
            let hz = q as f32 * 0.05;
            let e = curv[6..].iter().map(|x| { let z = coef(x, hz); z.0 * z.0 + z.1 * z.1 }).sum::<f32>();
            if e > f.1 {
                f = (hz, e);
            }
        }
        let (wl, con) = wave(&pos, &curv[6..], f.0);
        let amp = mean(&curv[8..18].iter().map(|x| sd(x) * 2f32.sqrt()).collect::<Vec<_>>());
        [sp, f.0, 1.0 / wl, con, amp, g(&am), g(&bm), jerk, g(&ava), g(&avb)]
    })
}

/// Why is the wave long? Test wavelength = 2 pi * sensing distance / phase delay of muscle and body, by
/// changing only muscle time constant, sensing distance, sensing strength and command strength.
pub fn gait(path: &str) {
    let base = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    let mut arms = vec![];
    for tau in [70.0f32, 180.0, 350.0] {
        for lag in [0.5f32, 1.5, 2.6, 4.0] {
            for pg in [1.0f32, 4.0] {
                for co in [1.0f32, 0.3] {
                    arms.push((tau, lag, pg, co));
                }
            }
        }
    }
    println!("4 starts each; wl in BL (+ head to tail), con = phase consistency, jerk = share of time moving the wrong way, ok = starts that go forward/back/forward");
    println!("{:>4}{:>5}{:>5}{:>5} |{:>7}{:>6}{:>7}{:>7}{:>5}{:>6}{:>6} |{:>7}{:>7}{:>5} | ok", "tau", "lag", "sens", "cmd", "BL/s", "Hz", "wl", "pred", "con", "amp", "jerk", "AVA", "wl", "con");
    let rows: Vec<String> = arms.par_iter().map(|&(tau, lag, pg, co)| {
        let mut p = base;
        p.muscle_tau_ms = tau;
        p.proprio_lag = lag;
        p.proprio_gain *= pg;
        p.cmd_out *= co;
        let q: Vec<_> = (1..=4u64).into_par_iter().map(|k| phases(p, k, 0.0)).collect();
        let m = |i: usize, j: usize| mean(&q.iter().map(|x| x[i][j]).collect::<Vec<_>>());
        let om = TAU * m(0, 1);
        let ph = (om * tau * 1e-3).atan() + (om * 0.030).atan() + (om * 0.015).atan();
        let ok = q.iter().filter(|r| r[0][0] > 0.05 && r[1][0] < -0.05 && r[2][0] > 0.05).count();
        format!("{tau:>4}{lag:>5}{pg:>5}{co:>5} |{:>+7.2}{:>6.2}{:>+7.2}{:>7.2}{:>5.2}{:>6.1}{:>6.2} |{:>+7.2}{:>+7.2}{:>5.2} | {ok}/4",
            m(0, 0), m(0, 1), 1.0 / m(0, 2), TAU * lag / ph / NSEG as f32, m(0, 3), m(0, 4), m(0, 7), m(1, 0), 1.0 / m(1, 2), m(1, 3))
    }).collect();
    rows.iter().for_each(|r| println!("{r}"));
}

/// Local refinement of a parameter set that already crawls both ways: `bench refine <in> <gens> <pop> <seed> <out>`.
/// Search starts 1-2; report on starts 11-26, never used in the search. Head script off throughout.
pub fn refine(path: &str, gens: usize, pop: usize, seed: u64, out: &str) {
    let base = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    const KEYS: [&str; 13] = ["motor_offset", "chem_scale", "gap_scale", "cmd_out", "g_plat", "g_adapt", "tau_adapt", "proprio_gain", "proprio_lag", "bias_avb", "cmd_mutual", "muscle_gain", "muscle_tau_ms"];
    let make = |x: &[f32]| {
        let mut p = base;
        for (k, u) in KEYS.iter().zip(x) {
            p.set(k, base.get(k).unwrap() * u.exp());
        }
        p.proprio_lag = p.proprio_lag.clamp(0.0, 3.0);
        p.muscle_tau_ms = p.muscle_tau_ms.clamp(40.0, 400.0);
        p
    };
    let cost = |r: &[[f32; 10]; 3]| {
        let sp = |x: f32, t: f32| ((x - t) / 0.08).abs().min(5.0);
        let wn = |x: f32, s: f32| 5.0 * (s * 0.65 * x - 1.0).abs().min(2.0);
        let hz = |x: f32| 4.0 * (x.max(0.03) / 0.3).ln().abs().min(1.5);
        sp(r[0][0], 0.15) + sp(r[1][0], -0.15) + sp(r[2][0], 0.15)
            + wn(r[0][2], 1.0) + 0.7 * wn(r[1][2], -1.0) + 0.5 * wn(r[2][2], 1.0) + hz(r[0][1]) + 0.5 * hz(r[1][1])
            + r.iter().map(|q| 8.0 * q[7] + 4.0 * (1.0 - q[3]) + (3.0 - q[4]).max(0.0) + (q[4] - 9.0).max(0.0)).sum::<f32>()
    };
    let ok = |r: &[[f32; 10]; 3]| r[0][0] > 0.05 && r[1][0] < -0.05 && r[2][0] > 0.05;
    let show = |r: &[[f32; 10]; 3]| r.iter().map(|q| format!("{:+.2} BL/s {:.2}Hz wl {:+.2} amp {:.1} jerk {:.2}", q[0], q[1], 1.0 / q[2], q[4], q[7])).collect::<Vec<_>>().join(" | ");
    let mut rng = celegan_core::neurons::Rng::new(seed);
    let d = KEYS.len();
    let (mut mu, mut sg) = (vec![0.0f32; d], vec![0.35f32; d]);
    let mut best = (f32::INFINITY, vec![0.0f32; d]);
    for gen in 0..gens {
        let xs: Vec<Vec<f32>> = (0..pop).map(|i| if i == 0 { best.1.clone() } else { (0..d).map(|k| mu[k] + sg[k] * rng.normal()).collect() }).collect();
        let mut s: Vec<_> = xs.into_par_iter().map(|x| {
            let a = phases(make(&x), 1, 0.0);
            let ca = cost(&a);
            // a second start only for candidates the first one did not rule out
            let cb = if ca < 40.0 { cost(&phases(make(&x), 2, 0.0)) } else { ca + 5.0 };
            let v = 0.5 * ca.max(cb) + 0.25 * (ca + cb);
            (if v.is_finite() { v } else { 1e6 }, x, a)
        }).collect();
        s.sort_by(|a, b| a.0.total_cmp(&b.0));
        let el = (pop / 5).max(4);
        for k in 0..d {
            let m = s[..el].iter().map(|q| q.1[k]).sum::<f32>() / el as f32;
            let v = s[..el].iter().map(|q| (q.1[k] - m).powi(2)).sum::<f32>() / el as f32;
            mu[k] = m;
            sg[k] = (0.4 * sg[k] + 0.6 * v.sqrt() * 1.3).max(0.02);
        }
        best = (s[0].0, s[0].1.clone());
        println!("gen {gen:2} cost {:6.2} | {}", s[0].0, show(&s[0].2));
        std::fs::write(out, make(&best.1).to_flat()).expect("write");
    }
    let p = make(&best.1);
    let new: Vec<_> = (11..=26u64).into_par_iter().map(|k| phases(p, k, 0.0)).collect();
    println!("16 unseen starts: forward/back/forward {}/16", new.iter().filter(|r| ok(r)).count());
    let mut m = [[0.0f32; 10]; 3];
    new.iter().for_each(|r| for i in 0..3 { for j in 0..10 { m[i][j] += r[i][j] / 16.0; } });
    println!("unseen mean: {}", show(&m));
    println!("{}", p.to_flat().replace('\n', ""));
}

/// Which connections keep the body in step (a long wave)? Cut one kind at a time: `bench sync <params.json>`.
pub fn sync(path: &str) {
    let base = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    let c = Connectome::embedded();
    let set = |cl: &[&str]| members(&c.names, cl);
    let cmd = set(&["AVA", "AVB", "AVD", "AVE", "PVC"]);
    let ab = set(&["DA", "VA", "DB", "VB"]);
    let gaba = set(&["DD", "VD"]);
    let other: Vec<usize> = (0..N_NEURONS).filter(|i| !ab.contains(i) && !gaba.contains(i) && !cmd.contains(i)).collect();
    // (name, group a, group b, cut chemical, cut electrical), both directions
    let cuts: Vec<(&str, &[usize], &[usize], bool, bool)> = vec![
        ("nothing cut", &[], &[], false, false),
        ("command-A/B gaps", &cmd, &ab, false, true),
        ("command-A/B chemical", &cmd, &ab, true, false),
        ("A/B-A/B gaps", &ab, &ab, false, true),
        ("A/B-A/B chemical", &ab, &ab, true, false),
        ("A/B-DD/VD chemical", &ab, &gaba, true, false),
        ("A/B-DD/VD both", &ab, &gaba, true, true),
        ("others-A/B chemical", &other, &ab, true, false),
        ("others-A/B gaps", &other, &ab, false, true),
    ];
    let mut arms = vec![];
    for i in 0..cuts.len() {
        for lag in [0.5f32, 1.0] {
            for tau in [70.0f32, 130.0] {
                arms.push((i, lag, tau));
            }
        }
    }
    println!("{:<22}{:>5}{:>5} |{:>7}{:>6}{:>7}{:>5}{:>6} |{:>7}{:>7} | both ways", "cut", "lag", "tau", "BL/s", "Hz", "wl", "amp", "jerk", "AVA", "wl");
    let rows: Vec<String> = arms.par_iter().map(|&(i, lag, tau)| {
        let (name, a, b, chem, gap) = cuts[i];
        let mut p = base;
        p.proprio_lag = lag;
        p.muscle_tau_ms = tau;
        let q: Vec<_> = (1..=4u64).into_par_iter().map(|k| phases_with(p, k, 0.0, |w| {
            for &x in a {
                for &y in b {
                    if chem {
                        w.override_edge(x, y, false, 0.0);
                        w.override_edge(y, x, false, 0.0);
                    }
                    if gap {
                        w.scale_gap(x, y, 0.0);
                    }
                }
            }
        })).collect();
        let m = |i: usize, j: usize| mean(&q.iter().map(|x| x[i][j]).collect::<Vec<_>>());
        let ok = q.iter().filter(|r| r[0][0] > 0.05 && r[1][0] < -0.05 && r[2][0] > 0.05).count();
        format!("{name:<22}{lag:>5}{tau:>5} |{:>+7.2}{:>6.2}{:>+7.2}{:>5.1}{:>6.2} |{:>+7.2}{:>+7.2} | {ok}/4", m(0, 0), m(0, 1), 1.0 / m(0, 2), m(0, 4), m(0, 7), m(1, 0), 1.0 / m(1, 2))
    }).collect();
    rows.iter().for_each(|r| println!("{r}"));
}

/// Forward crawling only, head script off, over a random sample of the timing parameters (wiring gains fixed):
/// which settings give a real wave? `bench timing <params.json> <n> <seed> <out dir>` prints the best by wavelength.
pub fn timing(path: &str, n: usize, seed: u64, out: &str) {
    let base = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    const R: [(&str, f32, f32); 8] = [("muscle_tau_ms", 180.0, 500.0), ("tau_adapt", 100.0, 1500.0), ("g_adapt", 0.5, 10.0), ("g_plat", 0.01, 0.6),
        ("proprio_gain", 1.0, 20.0), ("proprio_lag", 0.02, 0.8), ("muscle_gain", 1.0, 8.0), ("motor_offset", 0.5, 12.0)];
    let mut rng = celegan_core::neurons::Rng::new(seed);
    let xs: Vec<WorldParams> = (0..n).map(|_| {
        let mut p = base;
        R.iter().for_each(|(k, a, b)| { p.set(k, a * (b / a).powf(rng.uniform())); });
        p
    }).collect();
    let pos: Vec<f32> = (6..NSEG).map(|x| x as f32).collect();
    let mut rows: Vec<(f32, [f32; 7], WorldParams)> = xs.into_par_iter().map(|p| {
        let mut w = kicked(p, 1);
        w.shortcuts.head_wave = 0.0;
        advance(&mut w, 15.0);
        let (mut curv, mut ce, mut he) = (vec![vec![]; NSEG], vec![], vec![]);
        for _ in 0..400 {
            advance(&mut w, SAMPLE_S);
            w.body().curvature().iter().enumerate().for_each(|(k, x)| curv[k].push(*x));
            ce.push(w.body().center());
            he.push(w.body().head());
        }
        let ax = celegan_core::events::axial_speed(&ce, &he, SAMPLE_S);
        let sp = mean(&ax);
        let win: Vec<f32> = ax.chunks(10).map(mean).collect();
        let jerk = win.iter().filter(|x| **x < 0.0).count() as f32 / win.len() as f32;
        let e: Vec<f32> = (2..40).map(|q| curv[6..].iter().map(|x| { let z = coef(x, q as f32 * 0.05); z.0 * z.0 + z.1 * z.1 }).sum()).collect();
        let i = (0..e.len()).fold(0, |a, b| if e[b] > e[a] { b } else { a });
        let f = (i + 2) as f32 * 0.05;
        let share = e[i] / e.iter().sum::<f32>().max(1e-9);
        let (wl, con) = wave(&pos, &curv[6..], f);
        let amp = mean(&curv[8..18].iter().map(|x| sd(x) * 2f32.sqrt()).collect::<Vec<_>>());
        let bad = 3.0 * (0.65 / wl - 1.0).abs() + (f / 0.3).ln().abs() + 4.0 * jerk + 2.0 * (1.0 - con) + (1.5 - amp).max(0.0) + (0.08 - sp).max(0.0) * 20.0;
        (if bad.is_finite() { bad } else { 1e6 }, [sp, f, wl, con, amp, jerk, share], p)
    }).collect();
    rows.sort_by(|a, b| a.0.total_cmp(&b.0));
    println!("{:>5} |{:>7}{:>6}{:>7}{:>6}{:>5}{:>6}{:>6} | {}", "score", "BL/s", "Hz", "wl", "con", "amp", "jerk", "share", R.map(|r| r.0).join(" "));
    for (i, (b, q, p)) in rows.iter().take(14).enumerate() {
        println!("{b:>5.2} |{:>+7.2}{:>6.2}{:>+7.2}{:>6.2}{:>5.1}{:>6.2}{:>6.2} | {}", q[0], q[1], q[2], q[3], q[4], q[5], q[6], R.map(|r| format!("{:.3}", p.get(r.0).unwrap())).join("  "));
        std::fs::write(format!("{out}/timing_{seed}_{i}.json"), p.to_flat()).expect("write");
    }
}

/// How long does a 0.4 s input make the worm back up? One trial: settle 20 s, watch 20 s untouched, then the input,
/// then 12 s. Returns [seconds AVA stays above half after the input, backward distance (BL), seconds spent moving
/// back, AVA on-share before, spontaneous reversals per min before, forward speed before, speed in the last 3 s].
fn touch_trial(p: WorldParams, k: u64, input: &[&str], poke: bool, before_s: f32) -> [f32; 7] {
    let mut w = kicked(p, k);
    w.shortcuts.head_wave = 0.0;
    let ava = ["AVAL", "AVAR"].map(|x| w.neuron_index(x).unwrap());
    let on = |w: &World| ava.iter().all(|&i| w.v()[i] > w.vh()[i]);
    advance(&mut w, 20.0);
    let watch = |w: &mut World, secs: f32| {
        let (mut ce, mut he, mut a) = (vec![w.body().center()], vec![w.body().head()], vec![]);
        for _ in 0..(secs / SAMPLE_S) as usize {
            advance(w, SAMPLE_S);
            ce.push(w.body().center());
            he.push(w.body().head());
            a.push(on(w) as u8 as f32);
        }
        let rev = celegan_core::events::reversals(&ce, &he, SAMPLE_S).len() as f32;
        (celegan_core::events::axial_speed(&ce, &he, SAMPLE_S), a, rev)
    };
    let (s0, a0, r0) = watch(&mut w, before_s);
    input.iter().for_each(|n| { let i = w.neuron_index(n).unwrap(); w.stimulate(i); });
    if poke {
        w.poke(celegan_core::world::Site::Head);
    }
    let (s1, a1, _) = watch(&mut w, 12.0);
    let held = a1.iter().skip(8).take_while(|x| **x > 0.5).count() as f32 * SAMPLE_S;
    // 1 s running mean, so a body bend is not counted as backing up
    let sm: Vec<f32> = s1.windows(20).map(mean).collect();
    let (mut pos, mut top, mut back) = (0.0f32, 0.0f32, 0.0f32);
    for v in &s1 {
        pos += v * SAMPLE_S;
        top = top.max(pos);
        back = back.max(top - pos);
    }
    let t_back = sm.iter().filter(|x| **x < -0.03).count() as f32 * SAMPLE_S;
    [held, back, t_back, mean(&a0), r0 * 60.0 / before_s, mean(&s0), mean(&s1[s1.len() - 60..])]
}

/// Sweep AVA's plateau currents: `bench plateau <params.json>`.
pub fn plateau(path: &str) {
    let base = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    let mut arms = vec![];
    for off in [6.0f32, 12.0] {
        for plat in [0.0f32, 1.0, 3.0, 6.0] {
            for ad in [1.0f32, 2.0, 4.0] {
                if plat > 0.0 || ad == 1.0 {
                    arms.push((off, plat, ad));
                }
            }
        }
    }
    println!("4 starts, 0.4 s input into AVA, then into the head touch neurons; AVA adaptation 3 s");
    println!("{:>4}{:>5}{:>5} |{:>7}{:>7}{:>7}{:>9}{:>8}{:>7} ||{:>7}{:>7}{:>7}{:>7}", "off", "plat", "x ad", "held s", "back", "t back", "on before", "rev/min", "speed", "held s", "back", "t back", "after");
    let rows: Vec<String> = arms.par_iter().map(|&(off, plat, ad)| {
        let mut p = base;
        p.net.cmd_offset = off;
        p.net.cmd_plat = plat;
        p.net.cmd_adapt = plat * ad;
        p.net.cmd_tau = 3000.0;
        let a: Vec<_> = (1..=4u64).into_par_iter().map(|k| touch_trial(p, k, &["AVAL", "AVAR"], false, 20.0)).collect();
        let t: Vec<_> = (1..=4u64).into_par_iter().map(|k| touch_trial(p, k, &[], true, 10.0)).collect();
        let m = |q: &[[f32; 7]], i: usize| mean(&q.iter().map(|x| x[i]).collect::<Vec<_>>());
        format!("{off:>4}{plat:>5}{ad:>5} |{:>7.2}{:>7.2}{:>7.2}{:>9.2}{:>8.1}{:>+7.2} ||{:>7.2}{:>7.2}{:>7.2}{:>+7.2}", m(&a, 0), m(&a, 1), m(&a, 2), m(&a, 3), m(&a, 4), m(&a, 5), m(&t, 0), m(&t, 1), m(&t, 2), m(&t, 6))
    }).collect();
    rows.iter().for_each(|r| println!("{r}"));
}

/// AVA's voltage relative to half-activation around a 0.4 s input, and what each current contributes at rest.
pub fn avatrace(path: &str) {
    let base = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    let c = Connectome::embedded();
    let i = c.index_of("AVAL").unwrap();
    let cmd = members(&c.names, &["DA", "VA"]);
    let (mut ga, mut go, mut ch) = (0.0f32, 0.0f32, 0.0f32);
    for k in c.gap.row(i) {
        if cmd.contains(&(c.gap.col[k] as usize)) { ga += c.gap.w[k] } else { go += c.gap.w[k] }
    }
    for k in c.chem.row(i) { ch += c.chem.w[k] }
    println!("AVAL rest conductances (nS): gaps to A motor {:.2}, other gaps {:.2}, chemical if all half open {:.2}, leak 0.10", ga * base.net.gap_scale * base.cmd_out, go * base.net.gap_scale, ch * base.net.chem_scale * 0.5);
    let ts = [-0.1f32, 0.05, 0.2, 0.39, 0.45, 0.6, 1.0, 2.0, 4.0, 8.0];
    println!("mV from half-activation; {:>6}{:>5} |{}", "plat", "off", ts.iter().map(|t| format!("{t:>7}")).collect::<String>());
    for (plat, off) in [(0.0f32, 0.0f32), (0.0, 6.0), (3.0, 6.0), (8.0, 6.0), (20.0, 6.0), (8.0, 12.0), (20.0, 12.0)] {
        let mut p = base;
        (p.net.cmd_plat, p.net.cmd_offset, p.net.cmd_adapt, p.net.cmd_tau) = (plat, off, plat * 0.5, 3000.0);
        let mut w = kicked(p, 1);
        w.shortcuts.head_wave = 0.0;
        advance(&mut w, 19.9);
        let mut row = String::new();
        let mut now = -0.1f32;
        for (n, t) in ts.iter().enumerate() {
            advance(&mut w, t - now);
            now = *t;
            row += &format!("{:>7.1}", w.v()[i] - w.vh()[i]);
            if n == 0 {
                advance(&mut w, 0.1);
                now = 0.0;
                ["AVAL", "AVAR"].iter().for_each(|x| { let j = w.neuron_index(x).unwrap(); w.stimulate(j) });
            }
        }
        println!("{:>30}{plat:>6}{off:>5} |{row}   vh {:.1}", "", w.vh()[i]);
    }
}

/// Search for one worm that does both: a realistic wave, and a head-touch reversal that ends by itself.
/// `bench joint <in> <gens> <pop> <seed> <out>`. Chemical synapses are kept at 0.002-0.03 nS so the senses can reach
/// the motor circuit. Head touch and AVA firing are used for fitting; the other literature rows are not.
pub fn joint(path: &str, gens: usize, pop: usize, seed: u64, out: &str) {
    let base = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    const R: [(&str, f32, f32, bool); 18] = [("motor_offset", 1.0, 20.0, false), ("chem_scale", 0.002, 0.03, true), ("gap_scale", 0.003, 0.06, true), ("cmd_out", 0.5, 40.0, true),
        ("g_plat", 0.01, 0.6, false), ("g_adapt", 0.2, 10.0, false), ("tau_adapt", 300.0, 4000.0, false), ("proprio_gain", 0.5, 20.0, false), ("proprio_lag", 0.05, 2.0, false),
        ("bias_avb", 0.1, 30.0, true), ("cmd_mutual", 0.5, 60.0, true), ("muscle_gain", 0.8, 8.0, false), ("muscle_tau_ms", 60.0, 400.0, false), ("touch_current", 5.0, 100.0, true),
        ("cmd_plat", 0.3, 20.0, true), ("cmd_adapt", 0.3, 60.0, true), ("cmd_tau", 1000.0, 8000.0, true), ("cmd_offset", 4.0, 25.0, true)];
    let make = |x: &[f32]| {
        let mut p = base;
        p.net.homeo = 1.0;
        R.iter().zip(x).for_each(|((k, a, b, _), u)| { assert!(p.set(k, a * (b / a).powf(*u)), "{k}"); });
        p
    };
    // [speed, Hz, wave number, consistency, amplitude, jerk] before; per input: [distance back, seconds back, speed 6-10 s after, wave number while backing]
    let trial = |p: WorldParams, k: u64| -> ([f32; 6], [[f32; 4]; 2]) {
        let mut w = kicked(p, k);
        w.shortcuts.head_wave = 0.0;
        let pos: Vec<f32> = (6..NSEG).map(|x| x as f32).collect();
        let look = |w: &mut World, secs: f32| {
            let (mut curv, mut ce, mut he) = (vec![vec![]; NSEG], vec![], vec![]);
            for _ in 0..(secs / SAMPLE_S).round() as usize {
                advance(w, SAMPLE_S);
                w.body().curvature().iter().enumerate().for_each(|(k, x)| curv[k].push(*x));
                ce.push(w.body().center());
                he.push(w.body().head());
            }
            let mut f = (0.1f32, 0.0f32);
            for q in 2..30 {
                let hz = q as f32 * 0.05;
                let e = curv[6..].iter().map(|x| { let z = coef(x, hz); z.0 * z.0 + z.1 * z.1 }).sum::<f32>();
                if e > f.1 { f = (hz, e); }
            }
            let (wl, con) = wave(&pos, &curv[6..], f.0);
            let amp = mean(&curv[8..18].iter().map(|x| sd(x) * 2f32.sqrt()).collect::<Vec<_>>());
            (celegan_core::events::axial_speed(&ce, &he, SAMPLE_S), f.0, 1.0 / wl, con, amp)
        };
        advance(&mut w, 15.0);
        let (s, hz, wn, con, amp) = look(&mut w, 15.0);
        let sp = mean(&s);
        let win: Vec<f32> = s.chunks(10).map(mean).collect();
        let jerk = win.iter().filter(|x| **x < 0.0).count() as f32 / win.len() as f32;
        let ava = ["AVAL", "AVAR"].map(|x| w.neuron_index(x).unwrap());
        let q = [true, false].map(|touch| {
            if touch { w.poke(celegan_core::world::Site::Head) } else { ava.iter().for_each(|&i| w.stimulate(i)) }
            let (s1, _, wb, ..) = look(&mut w, 4.0);
            let (s2, ..) = look(&mut w, 6.0);
            let (mut x, mut top, mut back) = (0.0f32, 0.0f32, 0.0f32);
            for v in s1.iter().chain(&s2) {
                x += v * SAMPLE_S;
                top = top.max(x);
                back = back.max(top - x);
            }
            let all: Vec<f32> = s1.iter().chain(&s2).cloned().collect();
            let t = all.windows(16).filter(|v| mean(v) < -0.03).count() as f32 * SAMPLE_S;
            [back, t, mean(&s2[s2.len() - 80..]), wb]
        });
        ([sp, hz, wn, con, amp, jerk], q)
    };
    type T = ([f32; 6], [[f32; 4]; 2]);
    let cost = |(g, r): &T| {
        let gait = ((g[0] - 0.15) / 0.06).abs().min(4.0) + 5.0 * (0.65 * g[2] - 1.0).abs().min(2.0) + 4.0 * (g[1] / 0.3).ln().abs().min(1.5) + 10.0 * g[5]
            + (2.5 - g[4]).max(0.0) + (g[4] - 8.0).max(0.0);
        let rev = |q: &[f32; 4]| 6.0 * (1.0 - q[0] / 0.3).max(0.0) + 2.0 * (q[0] / 0.8 - 1.0).max(0.0) + 2.0 * (1.0 - q[1] / 2.0).max(0.0) + (q[1] - 4.0).max(0.0) + 4.0 * ((0.08 - q[2]) / 0.08).clamp(0.0, 2.0);
        gait + rev(&r[0]) + rev(&r[1])
    };
    let ok = |(g, r): &T| g[0] > 0.05 && r.iter().all(|q| q[0] > 0.1 && q[2] > 0.05);
    let show = |(g, r): &T| format!("{:+.2} BL/s {:.2}Hz wl {:+.2} amp {:.1} jerk {:.2} | touch: back {:.2} BL {:.1} s then {:+.2} | AVA: back {:.2} BL {:.1} s then {:+.2}",
        g[0], g[1], 1.0 / g[2], g[4], g[5], r[0][0], r[0][1], r[0][2], r[1][0], r[1][1], r[1][2]);
    let mut rng = celegan_core::neurons::Rng::new(seed);
    let d = R.len();
    let mut mu: Vec<f32> = R.iter().map(|(k, a, b, _)| ((base.get(k).unwrap().max(1e-6) / a).ln() / (b / a).ln()).clamp(0.0, 1.0)).collect();
    // gait gains start near the seed worm; command and touch gains are unknown, so start wide
    let mut sg: Vec<f32> = R.iter().map(|r| if r.3 { 0.25 } else { 0.03 }).collect();
    R.iter().zip(&mut mu).filter(|(r, _)| r.0.starts_with("cmd_") || r.0 == "touch_current").for_each(|(_, m)| *m = 0.5);
    let mut best: Option<Vec<f32>> = None;
    for gen in 0..gens {
        let n = if gen == 0 { pop * 4 } else { pop };
        let xs: Vec<Vec<f32>> = (0..n).map(|i| match &best {
            Some(b) if i == 0 => b.clone(),
            _ => (0..d).map(|k| (mu[k] + sg[k] * rng.normal()).clamp(0.0, 1.0)).collect(),
        }).collect();
        let mut s: Vec<(f32, Vec<f32>, T)> = xs.into_par_iter().map(|x| {
            let a = trial(make(&x), 1);
            let ca = cost(&a);
            let cb = if ca < 24.0 { (2..=4).map(|k| cost(&trial(make(&x), k))).fold(0.0, f32::max) } else { ca + 4.0 };
            let v = 0.5 * ca.max(cb) + 0.25 * (ca + cb);
            (if v.is_finite() { v } else { 1e6 }, x, a)
        }).collect();
        s.sort_by(|a, b| a.0.total_cmp(&b.0));
        let el = (pop / 5).max(6);
        for k in 0..d {
            let m = s[..el].iter().map(|q| q.1[k]).sum::<f32>() / el as f32;
            let v = s[..el].iter().map(|q| (q.1[k] - m).powi(2)).sum::<f32>() / el as f32;
            mu[k] = m;
            sg[k] = (0.4 * sg[k] + 0.6 * v.sqrt() * 1.3).max(0.012);
        }
        println!("gen {gen:2} cost {:6.2} | {}", s[0].0, show(&s[0].2));
        best = Some(s[0].1.clone());
        std::fs::write(out, make(&s[0].1).to_flat()).expect("write");
    }
    let p = make(&best.unwrap());
    let new: Vec<_> = (11..=26u64).into_par_iter().map(|k| trial(p, k)).collect();
    println!("16 unseen starts: crawls, backs up to touch and to AVA, and recovers: {}/16", new.iter().filter(|r| ok(r)).count());
    new.iter().take(4).for_each(|r| println!("   {}", show(r)));
    println!("{}", p.to_flat().replace('\n', ""));
}

/// Hold AVA on in several parameter files: does the worm really turn around? `bench flip <a.json> <b.json> ...`
pub fn flip(paths: &[String]) {
    println!("8 starts: forward / AVA held / released; speed BL/s, wavelength BL, A and B motor activation");
    let rows: Vec<String> = paths.par_iter().map(|path| {
        let p = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
        let q: Vec<_> = (1..=8u64).into_par_iter().map(|k| phases(p, k, 0.0)).collect();
        let m = |i: usize, j: usize| mean(&q.iter().map(|x| x[i][j]).collect::<Vec<_>>());
        let ok = q.iter().filter(|r| r[0][0] > 0.05 && r[1][0] < -0.05 && r[2][0] > 0.05).count();
        let ph = |i: usize| format!("{:+.2} {:.2}Hz wl {:+.2} amp {:.1} jerk {:.2} A {:.2} B {:.2} AVA {:.2} AVB {:.2}", m(i, 0), m(i, 1), 1.0 / m(i, 2), m(i, 4), m(i, 7), m(i, 5), m(i, 6), m(i, 8), m(i, 9));
        format!("{:<26} {ok}/8 | {} | {} | {}", path.rsplit(['/', '\\']).next().unwrap(), ph(0), ph(1), ph(2))
    }).collect();
    rows.iter().for_each(|r| println!("{r}"));
}

/// Food steering shortcut against a food-blind twin (same start, same place, steering off): `bench foodsteer <params> <pairs> <first>`.
pub fn foodsteer(path: &str, pairs: u64, first: u64) {
    let base = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    println!("{pairs} pairs, 120 s, food 2.5 BL from the head at a random bearing; mean with steering, blind twin, difference [95% CI]");
    let run = |k: u64, steer: f32| -> [f32; 3] {
        let bearing = celegan_core::neurons::Rng::new(5000 + k).uniform() * TAU;
        let mut w = kicked(base, k);
        (w.shortcuts.head_wave, w.shortcuts.mirror, w.shortcuts.food_steer) = (0.8, 1.0, steer);
        advance(&mut w, 20.0);
        let h = w.body().head();
        let f = (h.0 + 2.5 * bearing.cos(), h.1 + 2.5 * bearing.sin());
        w.set_food(f.0, f.1, true);
        let (mut d, mut ate) = (vec![], false);
        for _ in 0..1200 {
            advance(&mut w, 0.1);
            let h = w.body().head();
            d.push((h.0 - f.0).hypot(h.1 - f.1));
            ate |= w.eating();
        }
        [100.0 * d.iter().filter(|x| **x < 1.0).count() as f32 / d.len() as f32, mean(&d[600..]), 100.0 * ate as u8 as f32]
    };
    let blind: Vec<_> = (first..first + pairs).into_par_iter().map(|k| run(k, 0.0)).collect();
    println!("{:>7} |{:>36} |{:>36} |{:>36}", "steer", "% of time within 1 BL", "distance, last 60 s (BL)", "% that reach and eat it");
    for s in [-40.0f32, -60.0, -80.0] {
        let a: Vec<_> = (first..first + pairs).into_par_iter().map(|k| run(k, s)).collect();
        let col = |i: usize| {
            let x: Vec<f32> = a.iter().zip(&blind).map(|(p, q)| p[i] - q[i]).collect();
            let half = (2.0 + 2.8 / (x.len() as f32 - 1.0)) * sd(&x) / (x.len() as f32 - 1.0).sqrt();
            let m = |v: &Vec<[f32; 3]>| mean(&v.iter().map(|r| r[i]).collect::<Vec<_>>());
            format!("{:>6.1} vs{:>6.1}: {:+6.1} [{:+.1},{:+.1}]", m(&a), m(&blind), mean(&x), mean(&x) - half, mean(&x) + half)
        };
        println!("{s:>7} |{:>36} |{:>36} |{:>36}", col(0), col(1), col(2));
    }
}

/// Does a head touch reach AVA? Three touches 25 s apart in 6 starts per setting, mirror switch on.
pub fn touchgrid(path: &str) {
    let base = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    println!("{:>7}{:>6}{:>5}{:>6}{:>6} |{:>7}{:>7}{:>6} |{:>9}{:>8}{:>9}{:>8}", "inter", "cmdout", "touch", "plat", "adapt", "BL/s", "wl", "AVA%", "touch on", "held s", "back BL", "2nd 12s");
    let mut arms = vec![];
    for ch in [8.0f32, 12.0, 18.0] {
        for tc in [0.03f32, 0.1] {
            for off in [25.0f32, 80.0] {
                for (pl, ad) in [(4.0f32, 1.2f32), (4.0, 3.0), (10.0, 3.0), (10.0, 8.0)] { arms.push((ch, tc, off, pl, ad)) }
            }
        }
    }
    let rows: Vec<String> = arms.into_par_iter().map(|(ch, tc, off, pl, ad)| {
        let mut p = base;
        p.chem_inter = ch;
        p.cmd_out = tc;
        p.touch_current = off;
        (p.net.cmd_plat, p.net.cmd_adapt, p.net.cmd_tau, p.net.cmd_offset) = (pl, ad, 3000.0, 4.0);
        let r: Vec<Vec<f32>> = (11..=16u64).into_par_iter().map(|k| {
            let mut w = kicked(p, k);
            (w.shortcuts.head_wave, w.shortcuts.mirror) = (0.8, 1.0);
            let ava = ["AVAL", "AVAR"].map(|x| w.neuron_index(x).unwrap());
            let run = |w: &mut World, secs: f32| {
                let (mut on, mut ce, mut he, mut wl) = (vec![], vec![], vec![], vec![]);
                for _ in 0..(secs * 20.0) as usize {
                    advance(w, 0.05);
                    on.push((ava.iter().map(|&i| w.v()[i] - w.vh()[i]).sum::<f32>() > 0.0) as u8 as f32);
                    ce.push(w.body().center());
                    he.push(w.body().head());
                    wl.push(w.metrics().wavelength_bl());
                }
                (on, celegan_core::events::axial_speed(&ce, &he, 0.05), median(wl))
            };
            advance(&mut w, 15.0);
            let (on, sp, wl) = run(&mut w, 10.0);
            let mut out = vec![mean(&sp), wl, 100.0 * mean(&on), 0.0, 0.0, 0.0, 0.0];
            for _ in 0..3 {
                w.poke(celegan_core::world::Site::Head);
                let (on, sp, _) = run(&mut w, 25.0);
                let (mut x, mut top, mut back) = (0.0f32, 0.0f32, 0.0f32);
                for v in &sp[..200] { x += v * 0.05; top = top.max(x); back = back.max(top - x); }
                out[3] += on[..10].iter().any(|v| *v > 0.0) as u8 as f32 / 3.0;
                out[4] += on[..240].iter().sum::<f32>() * 0.05 / 3.0;
                out[5] += back / 3.0;
                out[6] += mean(&sp[240..]) / 3.0;
            }
            out
        }).collect();
        let m = |i: usize| mean(&r.iter().map(|x| x[i]).collect::<Vec<_>>());
        format!("{:>7}{tc:>6}{off:>5}{pl:>6}{ad:>6} |{:>+7.2}{:>7.2}{:>6.0} |{:>8.0}%{:>8.1}{:>9.2}{:>+8.2}", p.chem_inter, m(0), m(1), m(2), 100.0 * m(3), m(4), m(5), m(6))
    }).collect();
    rows.iter().for_each(|r| println!("{r}"));
}
fn median(mut x: Vec<f32>) -> f32 {
    x.sort_by(f32::total_cmp);
    x[x.len() / 2]
}

/// Follow a head touch cell by cell: mV from half-activation. `bench touchtrace <params> <chem_inter>`.
pub fn touchtrace(path: &str, inter: f32) {
    let mut p = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    if inter > 0.0 { p.chem_inter = inter; }
    let mut w = kicked(p, 11);
    (w.shortcuts.head_wave, w.shortcuts.mirror) = (0.8, 1.0);
    advance(&mut w, 25.0);
    let cells = ["ALML", "AVM", "AVDL", "AVDR", "AVEL", "AVAL", "AVAR", "AVBL", "AVBR", "PVCL", "RIML", "SAAVL", "FLPL", "PQR"];
    let ix = cells.map(|x| w.neuron_index(x).unwrap());
    println!("chem_inter {inter}: mV from half-activation\n{:>7}{}", "s", cells.iter().map(|c| format!("{c:>7}")).collect::<String>());
    let mut now = 0.0f32;
    for t in [0.0f32, 0.05, 0.2, 0.39, 0.6, 1.0, 2.0] {
        if t > now { advance(&mut w, t - now); now = t; }
        println!("{t:>7}{}", ix.iter().map(|&i| format!("{:>7.1}", w.v()[i] - w.vh()[i])).collect::<String>());
        if t == 0.0 { w.poke(celegan_core::world::Site::Head); }
    }
}

/// Free crawling (no food, no touch) at several noise levels: `bench free <params> <starts> <first>`.
pub fn free(path: &str, n: u64, first: u64) {
    let base = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    println!("{n} starts, 120 s, nothing on the plate\n{:>6} |{:>9}{:>7}{:>7} |{:>9}{:>10}{:>10} |{:>12}", "noise", "BL/s fwd", "Hz", "wl", "rev/min", "s each", "BL each", "starts with 0");
    for sg in [2.0f32] {
        let r: Vec<[f32; 7]> = (first..first + n).into_par_iter().map(|k| {
            let mut p = base;
            p.net.noise_sigma = sg;
            let mut w = kicked(p, k);
            (w.shortcuts.head_wave, w.shortcuts.mirror) = (0.8, 1.0);
            advance(&mut w, 20.0);
            let (mut ce, mut he, mut wl, mut hz) = (vec![], vec![], vec![], vec![]);
            for _ in 0..1200 {
                advance(&mut w, 0.1);
                ce.push(w.body().center());
                he.push(w.body().head());
                wl.push(w.metrics().wavelength_bl());
                hz.push(w.metrics().gait_hz());
            }
            let sp = celegan_core::events::axial_speed(&ce, &he, 0.1);
            let ev = celegan_core::events::reversals(&ce, &he, 0.1);
            let fwd: Vec<f32> = sp.iter().cloned().filter(|v| *v > 0.0).collect();
            let c = ev.len() as f32;
            let back: f32 = sp.iter().filter(|v| **v < 0.0).map(|v| -v * 0.1).sum();
            let secs = sp.iter().filter(|v| **v < 0.0).count() as f32 * 0.1;
            [mean(&fwd), median(hz), median(wl), c / 2.0, if c > 0.0 { secs / c } else { 0.0 }, if c > 0.0 { back / c } else { 0.0 }, (c == 0.0) as u8 as f32]
        }).collect();
        let m = |i: usize| mean(&r.iter().map(|x| x[i]).collect::<Vec<_>>());
        println!("{sg:>6} |{:>+9.2}{:>7.2}{:>7.2} |{:>9.2}{:>10.1}{:>10.2} |{:>12.0}", m(0), m(1), m(2), m(3), m(4), m(5), m(6) * n as f32);
    }
}

/// Which inputs turn AVA on? Share of 8 starts in which it comes on within 1 s of the input (each input in its own run),
/// for several strengths of the forced command inhibition. Also the voltage range each cell group reaches.
pub fn fires(path: &str) {
    let base = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    let names = Connectome::embedded().names;
    let groups: Vec<(&str, Vec<&str>)> = vec![("head", vec![]), ("tail", vec![]), ("none", vec![]), ("AVD", vec!["AVDL", "AVDR"]), ("AVE", vec!["AVEL", "AVER"]), ("ASH", vec!["ASHL", "ASHR"]), ("ALM", vec!["ALML", "ALMR"]),
        ("AVM", vec!["AVM"]), ("RIM", vec!["RIML", "RIMR"]), ("AVB", vec!["AVBL", "AVBR"]), ("PVC", vec!["PVCL", "PVCR"]), ("PLM", vec!["PLML", "PLMR"])];
    println!("{:>6}{:>7} |{} | one random neuron", "inter", "mutual", groups.iter().map(|g| format!("{:>6}", g.0)).collect::<String>());
    for inter in [base.chem_inter] {
        for mu in [base.cmd_mutual] {
            let mut p = base;
            (p.chem_inter, p.cmd_mutual) = (inter, mu);
            let go = |k: u64, f: &dyn Fn(&mut World)| -> f32 {
                let mut w = kicked(p, k);
                (w.shortcuts.head_wave, w.shortcuts.mirror) = (0.8, 1.0);
                advance(&mut w, 15.0);
                let ava = ["AVAL", "AVAR"].map(|x| w.neuron_index(x).unwrap());
                f(&mut w);
                (0..20).any(|_| { advance(&mut w, 0.05); ava.iter().map(|&i| w.v()[i] - w.vh()[i]).sum::<f32>() > 0.0 }) as u8 as f32
            };
            let row: String = groups.iter().map(|(g, cells)| {
                let r: Vec<f32> = (27..=34u64).into_par_iter().map(|k| go(k, &|w: &mut World| match *g {
                    "head" => w.poke(celegan_core::world::Site::Head),
                    "tail" => w.poke(celegan_core::world::Site::Tail),
                    _ => cells.iter().for_each(|c| { let i = w.neuron_index(c).unwrap(); w.stimulate(i) }),
                })).collect();
                format!("{:>5.0}%", 100.0 * mean(&r))
            }).collect();
            let rnd: Vec<f32> = (0..150u64).into_par_iter().map(|j| { let i = celegan_core::neurons::Rng::new(900 + j).next_u64() as usize % N_NEURONS; if names[i].starts_with("AVA") { 0.0 } else { go(27 + j % 8, &|w: &mut World| w.stimulate(i)) } }).collect();
            println!("{inter:>6}{mu:>7} |{row} | {:.0}%", 100.0 * mean(&rnd));
        }
    }
    let mut w = kicked(base, 27);
    (w.shortcuts.head_wave, w.shortcuts.mirror) = (0.8, 1.0);
    let (mut lo, mut hi) = (vec![f32::MAX; N_NEURONS], vec![f32::MIN; N_NEURONS]);
    advance(&mut w, 15.0);
    for _ in 0..400 { advance(&mut w, 0.05); for i in 0..N_NEURONS { lo[i] = lo[i].min(w.v()[i]); hi[i] = hi[i].max(w.v()[i]); } }
    let mut o: Vec<usize> = (0..N_NEURONS).collect();
    o.sort_by(|&a, &b| hi[b].total_cmp(&hi[a]));
    println!("highest mV: {}", o[..12].iter().map(|&i| format!("{} {:.0}", names[i], hi[i])).collect::<Vec<_>>().join(", "));
    o.sort_by(|&a, &b| lo[a].total_cmp(&lo[b]));
    println!("lowest mV: {}  | cells above +20 mV: {}, below -90 mV: {}", o[..8].iter().map(|&i| format!("{} {:.0}", names[i], lo[i])).collect::<Vec<_>>().join(", "), hi.iter().filter(|x| **x > 20.0).count(), lo.iter().filter(|x| **x < -90.0).count());
}

/// Fit the command and touch settings around a worm that already crawls well. Scored on: gait, backing up after a head
/// touch and recovering, not backing up after a tail touch, and not backing up much on its own.
/// `bench command_fit <in> <gens> <pop> <seed> <out>`
pub fn command_fit(path: &str, gens: usize, pop: usize, seed: u64, out: &str) {
    let base = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    const R: [(&str, f32, f32, f32); 19] = [("chem_inter", 3.0, 40.0, 0.12), ("cmd_out", 0.02, 1.0, 0.15), ("cmd_mutual", 1.0, 60.0, 0.15), ("touch_current", 10.0, 100.0, 0.2), ("bias_avb", 0.1, 30.0, 0.2),
        ("cmd_plat", 1.0, 30.0, 0.15), ("cmd_adapt", 0.3, 20.0, 0.15), ("cmd_tau", 1000.0, 8000.0, 0.15), ("cmd_offset", 2.0, 25.0, 0.2),
        ("chem_scale", 0.0005, 0.004, 0.12), ("gap_scale", 0.01, 0.2, 0.12), ("proprio_gain", 3.0, 15.0, 0.12), ("muscle_tau_ms", 100.0, 300.0, 0.12), ("muscle_gain", 2.0, 8.0, 0.12), ("motor_offset", 5.0, 30.0, 0.12),
        ("g_adapt", 0.5, 10.0, 0.12), ("tau_adapt", 400.0, 3000.0, 0.12), ("g_plat", 0.02, 1.0, 0.12), ("proprio_lag", 0.1, 2.0, 0.12)];
    let make = |x: &[f32]| {
        let mut p = base;
        R.iter().zip(x).for_each(|((k, a, b, _), u)| { assert!(p.set(k, a * (b / a).powf(*u)), "{k}"); });
        p
    };
    // speed, Hz, wavelength, amplitude, AVA on % at rest | head touch: distance back, seconds AVA on, speed 8-14 s after | tail touch: distance back
    let trial = |p: WorldParams, k: u64| -> [f32; 9] {
        let mut w = kicked(p, k);
        (w.shortcuts.head_wave, w.shortcuts.mirror) = (0.8, 1.0);
        let ava = ["AVAL", "AVAR"].map(|x| w.neuron_index(x).unwrap());
        let run = |w: &mut World, secs: f32| {
            let (mut on, mut ce, mut he, mut wl, mut hz, mut am) = (0.0f32, vec![], vec![], vec![], vec![], vec![vec![]; NSEG]);
            for _ in 0..(secs * 10.0) as usize {
                advance(w, 0.1);
                on += 0.1 * (ava.iter().map(|&i| w.v()[i] - w.vh()[i]).sum::<f32>() > 0.0) as u8 as f32;
                ce.push(w.body().center());
                he.push(w.body().head());
                wl.push(w.metrics().wavelength_bl());
                hz.push(w.metrics().gait_hz());
                w.body().curvature().iter().enumerate().for_each(|(i, x)| am[i].push(*x));
            }
            let amp = mean(&am[4..20].iter().map(|x| sd(x) * 2f32.sqrt()).collect::<Vec<_>>());
            (on, celegan_core::events::axial_speed(&ce, &he, 0.1), median(wl), median(hz), amp)
        };
        let back = |v: &[f32]| { let (mut x, mut top, mut b) = (0.0f32, 0.0f32, 0.0f32); for s in v { x += s * 0.1; top = top.max(x); b = b.max(top - x); } b };
        advance(&mut w, 15.0);
        let (on, sp, wl, hz, amp) = run(&mut w, 15.0);
        let q = [mean(&sp), hz, wl, amp, 100.0 * on / 15.0];
        w.poke(celegan_core::world::Site::Head);
        let (hon, hs, ..) = run(&mut w, 14.0);
        advance(&mut w, 6.0);
        w.poke(celegan_core::world::Site::Tail);
        let (_, ts, ..) = run(&mut w, 4.0);
        [q[0], q[1], q[2], q[3], q[4], back(&hs[..80]), hon, mean(&hs[80..]), back(&ts)]
    };
    let cost = |r: &[f32; 9]| ((r[0] - 0.15) / 0.05).abs().min(4.0) + 4.0 * (r[1] / 0.3).ln().abs().min(1.5) + 6.0 * (r[2] / 0.65).ln().abs().min(1.5) + (r[3] - 9.0).max(0.0) + (3.0 - r[3]).max(0.0)
        + 0.08 * (r[4] - 8.0).max(0.0) + 10.0 * (1.0 - r[5] / 0.35).max(0.0) + 3.0 * (r[5] / 0.8 - 1.0).max(0.0) + (r[6] - 5.0).max(0.0) + 5.0 * ((0.08 - r[7]) / 0.08).clamp(0.0, 2.0) + 12.0 * ((r[8] - 0.06) / 0.2).clamp(0.0, 1.0);
    let show = |r: &[f32; 9]| format!("{:+.2} BL/s {:.2} Hz wl {:.2} amp {:.1} AVA {:.0}% | head: back {:.2} BL, on {:.1} s, then {:+.2} | tail: back {:.2}", r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8]);
    let mut rng = celegan_core::neurons::Rng::new(seed);
    let mut mu: Vec<f32> = R.iter().map(|(k, a, b, _)| ((base.get(k).unwrap().max(1e-6) / a).ln() / (b / a).ln()).clamp(0.0, 1.0)).collect();
    let mut sg: Vec<f32> = R.iter().map(|r| r.3).collect();
    let mut best: Option<Vec<f32>> = None;
    for gen in 0..gens {
        let xs: Vec<Vec<f32>> = (0..if gen == 0 { 3 * pop } else { pop }).map(|i| match &best {
            Some(b) if i == 0 => b.clone(),
            _ => (0..R.len()).map(|k| (mu[k] + sg[k] * rng.normal()).clamp(0.0, 1.0)).collect(),
        }).collect();
        // fresh starts every generation, so a lucky start cannot win twice
        let ks = [1u64, 2, 100 + gen as u64, 200 + gen as u64, 300 + gen as u64];
        let mut s: Vec<(f32, Vec<f32>)> = xs.into_par_iter().map(|x| {
            let p = make(&x);
            let a = cost(&trial(p, ks[0]));
            let c: Vec<f32> = if a < 20.0 { ks.iter().map(|&k| cost(&trial(p, k))).collect() } else { vec![a + 5.0] };
            let v = 0.6 * mean(&c) + 0.4 * c.iter().cloned().fold(0.0, f32::max);
            (if v.is_finite() { v } else { 1e6 }, x)
        }).collect();
        s.sort_by(|a, b| a.0.total_cmp(&b.0));
        let el = (pop / 5).max(6);
        for k in 0..R.len() {
            let m = s[..el].iter().map(|q| q.1[k]).sum::<f32>() / el as f32;
            let v = s[..el].iter().map(|q| (q.1[k] - m).powi(2)).sum::<f32>() / el as f32;
            mu[k] = m;
            sg[k] = (0.4 * sg[k] + 0.6 * v.sqrt() * 1.2).max(0.012);
        }
        println!("gen {gen:2} cost {:6.2}", s[0].0);
        best = Some(s[0].1.clone());
        std::fs::write(out, make(&s[0].1).to_flat()).expect("write");
    }
    if gens == 0 {
        // just score the given file on 32 starts the searches never use
        let r: Vec<[f32; 9]> = (1011..=1042u64).into_par_iter().map(|k| trial(base, k)).collect();
        let m: [f32; 9] = std::array::from_fn(|i| median(r.iter().map(|q| q[i]).collect()));
        println!("32 unseen starts: head touch backs it up in {}, tail touch in {}, crawls on in {} | median {} | cost {:.2}", r.iter().filter(|q| q[5] > 0.1).count(), r.iter().filter(|q| q[8] > 0.1).count(),
            r.iter().filter(|q| q[7] > 0.05).count(), show(&m), mean(&r.iter().map(|q| cost(q)).collect::<Vec<_>>()));
        return;
    }
    for (label, x) in [("best", best.unwrap()), ("mean", mu.clone())] {
        let p = make(&x);
        let r: Vec<[f32; 9]> = (11..=26u64).into_par_iter().map(|k| trial(p, k)).collect();
        let m: [f32; 9] = std::array::from_fn(|i| median(r.iter().map(|q| q[i]).collect()));
        println!("{label}, 16 unseen starts: head touch backs it up in {}, tail touch in {}, crawls on in {} | median {} | cost {:.2}", r.iter().filter(|q| q[5] > 0.1).count(), r.iter().filter(|q| q[8] > 0.1).count(),
            r.iter().filter(|q| q[7] > 0.05).count(), show(&m), mean(&r.iter().map(|q| cost(q)).collect::<Vec<_>>()));
        std::fs::write(out.replace(".json", &format!("_{label}.json")), p.to_flat()).expect("write");
    }
}

/// Temperature steering strength: 8 starts, 1 degC per BL, starting at 20 degC. `bench thermo <params>`
pub fn thermo(path: &str) {
    let base = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    println!("mean distance from the preferred temperature (degC), 100-200 s; [starts within 1 degC on average]");
    println!("{:>7} |{:>18} |{:>18} |{:>18}", "steer", "22, along x", "22, along y", "18, along x");
    for s in [0.0f32, -5.0, -10.0, -20.0, -40.0] {
        let cols: String = [(1.0f32, 0.0f32, 22.0f32), (0.0, 1.0, 22.0), (1.0, 0.0, 18.0)].iter().map(|&(gx, gy, tc)| {
            let r: Vec<(f32, f32)> = (1..=8u64).into_par_iter().map(|k| {
                let mut w = World::with_params(k, base);
                (w.shortcuts.head_wave, w.shortcuts.mirror, w.shortcuts.thermo_steer) = (0.8, 1.0, s);
                w.set_thermal(Some(celegan_core::world::Thermal { t0: 20.0, gx, gy, tc }));
                advance(&mut w, 100.0);
                let t: Vec<f32> = (0..200).map(|_| { advance(&mut w, 0.5); w.head_temperature().unwrap() }).collect();
                (mean(&t.iter().map(|x| (x - tc).abs()).collect::<Vec<_>>()), (mean(&t) - tc).abs())
            }).collect();
            format!(" |{:>12.1} [{}/8]", mean(&r.iter().map(|x| x.0).collect::<Vec<_>>()), r.iter().filter(|x| x.1 < 1.0).count())
        }).collect();
        println!("{s:>7}{cols}");
    }
}

/// Touch at a random moment against an untouched twin (same start, same noise): how often does the worm back up by more
/// than 0.1 BL within 8 s? `bench twin <params> [starts]`
pub fn twin(path: &str, n: u64) {
    let p = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    let r: Vec<[f32; 4]> = (2001..2001 + n).into_par_iter().map(|k| {
        let mut rng = celegan_core::neurons::Rng::new(k);
        let when = 25.0 + 50.0 * rng.uniform();
        let any = rng.next_u64() as usize % N_NEURONS;
        [0, 1, 2, 3].map(|arm| {
            let mut w = kicked(p, k);
            (w.shortcuts.head_wave, w.shortcuts.mirror) = (0.8, 1.0);
            advance(&mut w, when);
            match arm {
                1 => w.poke(celegan_core::world::Site::Head),
                2 => w.poke(celegan_core::world::Site::Tail),
                3 => w.stimulate(any),
                _ => {}
            }
            let (mut ce, mut he) = (vec![], vec![]);
            for _ in 0..80 { advance(&mut w, 0.1); ce.push(w.body().center()); he.push(w.body().head()); }
            let (mut x, mut top, mut b) = (0.0f32, 0.0f32, 0.0f32);
            for s in celegan_core::events::axial_speed(&ce, &he, 0.1) { x += s * 0.1; top = top.max(x); b = b.max(top - x); }
            (b > 0.1) as u8 as f32
        })
    }).collect();
    let m = |i: usize| 100.0 * mean(&r.iter().map(|x| x[i]).collect::<Vec<_>>());
    println!("{:<18} backs up within 8 s: untouched {:.0}% | head touch {:.0}% | tail touch {:.0}% | one random neuron fired {:.0}%   ({n} starts, random times)", path.rsplit(['/', '\\']).next().unwrap(), m(0), m(1), m(2), m(3));
}

/// Share of starts whose best 3 s after a random moment covers more than 0.1 BL backward: [untouched, head, tail] in 12 s;
/// then [crawls on after the head touch, seconds AVA is on after it, forward speed, wavelength]. Arms are twins.
fn touch_rates(p: WorldParams, n: u64, first: u64) -> [f32; 7] {
    let r: Vec<[f32; 7]> = (first..first + n).into_par_iter().map(|k| {
        let when = 25.0 + 20.0 * celegan_core::neurons::Rng::new(k).uniform();
        let mut o = [0.0f32; 7];
        let mut start = kicked(p, k);
        (start.shortcuts.head_wave, start.shortcuts.mirror) = (0.0, if std::env::var("MIRROR_OFF").is_ok() { 0.0 } else { 1.0 });
        advance(&mut start, when);
        (o[5], o[6]) = (start.metrics().speed_bl_s(), start.metrics().wavelength_bl());
        let ava = start.neuron_index("AVAL").unwrap();
        for arm in 0..3 {
            let mut w = start.clone();
            if arm == 1 { w.poke(celegan_core::world::Site::Head) }
            if arm == 2 { w.poke(celegan_core::world::Site::Tail) }
            let (mut ce, mut he, mut on) = (vec![], vec![], 0.0f32);
            for _ in 0..(if arm == 1 { 220 } else { 120 }) {
                advance(&mut w, 0.1);
                ce.push(w.body().center());
                he.push(w.body().head());
                if ce.len() <= 120 && w.v()[ava] > w.vh()[ava] { on += 0.1; }
            }
            let v = celegan_core::events::axial_speed(&ce, &he, 0.1);
            let worst = v[..v.len().min(120)].windows(30).map(|q| q.iter().sum::<f32>() * 0.1).fold(0.0f32, f32::min);
            o[arm] = 100.0 * (worst < -0.1) as u8 as f32;
            if arm == 1 {
                o[3] = 100.0 * (v[v.len() - 80..].iter().sum::<f32>() * 0.1 > 0.4) as u8 as f32;
                o[4] = on;
            }
        }
        o
    }).collect();
    std::array::from_fn(|i| { let x: Vec<f32> = r.iter().map(|q| q[i]).collect(); if i < 4 { mean(&x) } else { median(x) } })
}

/// `bench quietgrid <params>`: which AVA plateau lets a head touch cause a proper reversal while leaving it quiet otherwise?
pub fn quietgrid(path: &str) {
    let base = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    println!("{:>6}{:>7}{:>7}{:>7} |{:>10}{:>6}{:>6}{:>9}{:>8} |{:>7}{:>6}", "plat", "adapt", "tau", "offset", "untouched", "head", "tail", "resumes", "AVA s", "BL/s", "wl");
    let mut arms = vec![];
    for a in [22.0f32, 30.0, 40.0] { for b in [0.2f32, 0.27] { for c in [5000.0f32, 9000.0] { for d in [1.0f32, 5.0, 10.0] { arms.push((a, b * a, c, d)) } } } }
    let mut rows: Vec<(f32, String)> = arms.into_par_iter().map(|(a, b, c, d)| {
        let mut p = base;
        (p.net.cmd_plat, p.net.cmd_adapt, p.net.cmd_tau, p.net.cmd_offset) = (a, b, c, d);
        let r = touch_rates(p, 12, 3001);
        (r[1] + 0.5 * r[3] - r[0] - 0.5 * r[2], format!("{a:>6}{b:>7}{c:>7}{d:>7} |{:>9.0}%{:>5.0}%{:>5.0}%{:>8.0}%{:>8.1} |{:>+7.2}{:>6.2}", r[0], r[1], r[2], r[3], r[4], r[5], r[6]))
    }).collect();
    rows.sort_by(|x, y| y.0.total_cmp(&x.0));
    rows.iter().take(14).for_each(|r| println!("{}", r.1));
    println!("... {} more", rows.len() - 14);
}

/// The touch numbers for given worms on fresh starts. `bench touchscore <starts> <first> <params>...`
pub fn touchscore(n: u64, first: u64, paths: &[String]) {
    println!("{:<14}{:>10}{:>6}{:>6}{:>9}{:>8} |{:>7}{:>6}   ({n} fresh starts)", "", "untouched", "head", "tail", "resumes", "AVA s", "BL/s", "wl");
    for f in paths {
        let r = touch_rates(WorldParams::from_flat(&std::fs::read_to_string(f).expect("params")), n, first);
        println!("{:<14}{:>9.0}%{:>5.0}%{:>5.0}%{:>8.0}%{:>8.1} |{:>+7.2}{:>6.2}", f.rsplit(['/', '\\']).next().unwrap(), r[0], r[1], r[2], r[3], r[4], r[5], r[6]);
    }
}

/// Does it move smoothly? For each worm and each suspect switched off: how fast the body changes its bend, against a
/// smooth wave of the same size and rhythm. `bench jerk <old params> <new params>`
/// ratio = rms bend rate / (2 pi f * rms bend), 1.0 for a pure travelling sine. fast % = share of bend power above 1.5 Hz.
/// jumps = moments per minute when any body part changes its bend by more than 4 /BL within 0.1 s.
pub fn jerk(old: &str, new: &str) {
    let read = |f: &str| WorldParams::from_flat(&std::fs::read_to_string(f).expect("params"));
    let (o, n) = (read(old), read(new));
    let with = |k: &str, v: f32| { let mut p = n; assert!(p.set(k, v), "{k}"); p };
    // label, params, mirror, trim, head_wave
    let arms: Vec<(&str, WorldParams, f32, f32, f32)> = vec![
        ("old worm", o, 0.0, 0.0, 0.8),
        ("new worm", n, 1.0, 0.8, 0.0),
        ("new, no flip", n, 0.0, 0.8, 0.0),
        ("new, no noise", with("noise_sigma", 0.0), 1.0, 0.8, 0.0),
        ("new, no trim", n, 1.0, 0.0, 0.0),
        ("new, old bend sensing gain", with("proprio_gain", o.proprio_gain), 0.0, 0.8, 0.0),
        ("new, old muscle gain", with("muscle_gain", o.muscle_gain), 1.0, 0.8, 0.0),
        ("new, half muscle gain", with("muscle_gain", 0.5 * n.muscle_gain), 0.0, 0.8, 0.0),
        ("new, slower muscles x2", with("muscle_tau_ms", 2.0 * n.muscle_tau_ms), 0.0, 0.8, 0.0),
    ];
    println!("{:<28}{:>7}{:>7}{:>8}{:>8}{:>8}{:>9}{:>9} | ratio by body part, head to tail", "", "Hz", "BL/s", "bend", "ratio", "fast %", "peak/s", "jumps/m");
    for (label, p, mirror, trim, hw) in arms {
        let r: Vec<([f32; 7], [f32; 6])> = (1..=10u64).into_par_iter().map(|k| {
            let mut w = kicked(p, k);
            (w.shortcuts.mirror, w.shortcuts.trim, w.shortcuts.head_wave) = (mirror, trim, hw);
            advance(&mut w, 20.0);
            let (dt, n) = (0.05f32, 1200usize);
            let (mut x, mut hz, mut sp) = (vec![], vec![], vec![]);
            for i in 0..n {
                advance(&mut w, dt);
                x.push(w.body().curvature().to_vec());
                if i % 20 == 0 { hz.push(w.metrics().gait_hz()); sp.push(w.metrics().speed_bl_s()); }
            }
            let f = median(hz);
            let ns = x[0].len();
            let (mut pw, mut fast, mut parts, mut rate2) = (0.0f32, 0.0f32, [0.0f32; 6], 0.0f32);
            let (mut peaks, mut jump) = (vec![], vec![false; n]);
            for s in 0..ns {
                let m = x.iter().map(|q| q[s]).sum::<f32>() / n as f32;
                let var = x.iter().map(|q| (q[s] - m).powi(2)).sum::<f32>() / n as f32;
                let rate: Vec<f32> = x.windows(2).map(|q| (q[1][s] - q[0][s]) / dt).collect();
                let v2 = rate.iter().map(|q| q * q).sum::<f32>() / rate.len() as f32;
                // smooth over 1/1.5 s and see what is left
                let h = 6usize;
                let left = (h..n - h).map(|i| { let a = x[i - h..=i + h].iter().map(|q| q[s]).sum::<f32>() / (2 * h + 1) as f32; (x[i][s] - a).powi(2) }).sum::<f32>() / (n - 2 * h) as f32;
                pw += var; fast += left; rate2 += v2;
                parts[s * 6 / ns] += (v2 / var.max(1e-6)).sqrt() / (std::f32::consts::TAU * f.max(0.05)) / (ns as f32 / 6.0);
                for i in 2..n { if (x[i][s] - x[i - 2][s]).abs() > 4.0 { jump[i] = true; } }
                peaks.extend(rate.iter().map(|q| q.abs()));
            }
            peaks.sort_by(f32::total_cmp);
            let starts = (1..n).filter(|&i| jump[i] && !jump[i - 1]).count() as f32;
            ([f, median(sp), (pw / ns as f32).sqrt(), (rate2 / pw).sqrt() / (std::f32::consts::TAU * f.max(0.05)), 100.0 * fast / pw, peaks[peaks.len() * 999 / 1000], starts], parts)
        }).collect();
        let m = |i: usize| median(r.iter().map(|q| q.0[i]).collect());
        let b = |i: usize| median(r.iter().map(|q| q.1[i]).collect());
        println!("{label:<28}{:>7.2}{:>+7.2}{:>8.1}{:>8.2}{:>8.1}{:>9.0}{:>9.1} | {}", m(0), m(1), m(2), m(3), m(4), m(5), m(6), (0..6).map(|i| format!("{:.1}", b(i))).collect::<Vec<_>>().join("  "));
    }
}

/// Record a crawl for drawing: 0.1 s frames for 60 s, head touch at 40 s. Prints one line per frame: AVA on, 24 x, 24 y, 24 bends.
/// `bench film <params> <head_wave> <trim> [seed]`
pub fn film(path: &str, head_wave: f32, trim: f32, seed: u64) {
    let p = WorldParams::from_flat(&std::fs::read_to_string(path).expect("params"));
    let mut w = World::with_params(seed, p);
    (w.shortcuts.head_wave, w.shortcuts.trim, w.shortcuts.mirror) = (head_wave, trim, 1.0);
    let ava = w.neuron_index("AVAL").unwrap();
    advance(&mut w, 15.0);
    for i in 0..600 {
        if i == 400 { w.poke(celegan_core::world::Site::Head); }
        advance(&mut w, 0.1);
        let b = w.body();
        let mut o = vec![(w.v()[ava] > w.vh()[ava]) as u8 as f32];
        o.extend(b.x.iter().take(24).map(|&v| v as f32));
        o.extend(b.y.iter().take(24).map(|&v| v as f32));
        o.extend(b.curvature());
        println!("{}", o.iter().map(|v| format!("{v:.3}")).collect::<Vec<_>>().join(" "));
    }
}
