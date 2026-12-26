//! Offline search for the global gains that make crawling emerge.
//! (mu, lambda) evolution strategy in log-space, rayon-parallel, deterministic seeds.
//!
//! The score rewards what the behaviour tests check, and explicitly punishes the
//! degenerate solution where every motor neuron fires in phase (dorsal/ventral not
//! alternating, a pulsing standing bend instead of a travelling wave).

use celegan_core::body::NSEG;
use celegan_core::neurons::Rng;
use celegan_core::posture::PostureAccumulator;
use celegan_core::world::{Site, World, WorldParams};
use rayon::prelude::*;

/// (key, lo, hi, start). Searched on a log scale. Floors keep proprioception and the
/// chemical synapses meaningfully on, so the search cannot hide behind gap-junction locking.
pub const SPACE: [(&str, f32, f32, f32); 14] = [
    ("muscle_gain", 1.0, 30.0, 6.0),
    ("muscle_tau_ms", 15.0, 300.0, 60.0),
    ("proprio_gain", 0.3, 6.0, 1.0),
    ("proprio_lag", 0.2, 4.0, 1.0),
    ("bias_avb", 0.1, 3.0, 0.5),
    ("gap_scale", 0.005, 0.1, 0.03),
    ("chem_scale", 0.015, 0.1, 0.03),
    ("noise_sigma", 0.05, 1.5, 0.3),
    ("g_adapt", 0.05, 3.0, 0.2),
    ("tau_adapt", 200.0, 8000.0, 800.0),
    ("g_plat", 0.05, 0.8, 0.2),
    ("cmd_mutual", 0.3, 100.0, 3.0),
    ("touch_current", 5.0, 60.0, 15.0),
    ("chemo_gain", 3.0, 300.0, 20.0),
];

#[derive(Default, Clone, Copy)]
pub struct Outcome {
    pub score: f32,
    pub hz: f32,
    pub speed: f32,
    pub dir: f32,
    pub p2p: f32,
    pub anti: f32,
    pub cv: f32,
    pub rev: f32,
    pub rev_ablated: f32,
    pub quiet: f32,
    pub ava: f32,
    pub wl: f32,
    pub pair: f32,
}

/// Real-worm targets (Fang-Yen et al. 2010, PNAS, crawling on agarose, N>10): wavelength 0.65 +- 0.03 body
/// lengths, frequency 0.30 +- 0.02 Hz. Speed: Yemini et al. 2013 N2 about 0.14 mm/s on a ~1 mm worm.
pub const REAL_WAVELENGTH_BL: f32 = 0.65;
pub const REAL_HZ: f32 = 0.30;
pub const REAL_SPEED_BL_S: f32 = 0.15;

/// Squared z-score that grows only linearly past 3 sigma, so far-off candidates still rank sensibly.
fn soft_z2(z: f32) -> f32 {
    let a = z.abs();
    if a < 3.0 { a * a } else { 9.0 + 6.0 * (a - 3.0) }
}

/// The browser's default neural step (see docs/perf.md: behaviour changes <1% against 0.1 ms).
const DT: f32 = 0.25;
/// Steps in 100 ms.
const S100: usize = (100.0 / DT) as usize;

fn run_ms(w: &mut World, ms: f32) {
    for _ in 0..(ms / DT) as usize {
        w.step(DT);
    }
}

/// Integrated progress of the body centre along the instantaneous heading.
struct Progress {
    last: (f32, f32),
    pub p: f32,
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

/// Worst net progress over any 3 s window while running `seconds`, and the highest AVA voltage.
/// Forward crawling gives +0.5..0.8 BL; gait wobble alone cannot make a 3 s window clearly negative.
fn backward_window(w: &mut World, seconds: f32) -> (f32, f32) {
    let ava = [w.neuron_index("AVAL").unwrap(), w.neuron_index("AVAR").unwrap()];
    let mut prog = Progress::new(w);
    let mut hist: Vec<f32> = vec![0.0];
    let (mut worst, mut ava_max) = (f32::MAX, f32::MIN);
    for i in 0..(seconds * 1000.0 / DT) as usize {
        w.step(DT);
        if i % S100 == S100 - 1 {
            prog.update(w); // every 100 ms, so 30 samples are a true 3 s window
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

fn pearson(a: &[f32], b: &[f32]) -> f32 {
    let n = a.len() as f32;
    let (ma, mb) = (a.iter().sum::<f32>() / n, b.iter().sum::<f32>() / n);
    let (mut sab, mut saa, mut sbb) = (0.0, 0.0, 0.0);
    for (x, y) in a.iter().zip(b) {
        sab += (x - ma) * (y - mb);
        saa += (x - ma).powi(2);
        sbb += (y - mb).powi(2);
    }
    if saa < 1e-12 || sbb < 1e-12 { 0.0 } else { sab / (saa * sbb).sqrt() }
}

pub fn score(wp: WorldParams, seed: u64) -> Outcome {
    // Run A: settle 60 s (the baseline adaptation runs for tens of seconds, so a shorter settle fits a
    // transient), measure 15 s, then head poke and watch the reversal.
    let mut w = World::with_params(seed, wp);
    run_ms(&mut w, 60_000.0);
    let mut prog = Progress::new(&w);
    let mut dors: Vec<Vec<f32>> = vec![vec![]; NSEG];
    let mut vent: Vec<Vec<f32>> = vec![vec![]; NSEG];
    let mut maxk = vec![];
    let mut hist: Vec<f32> = vec![0.0];
    let mut post = PostureAccumulator::new();
    let mut checks: Vec<(f32, f32)> = vec![]; // (hz, wavelength) every 3 s once the 6 s metric window is full
    let mut quiet = f32::MAX;
    for i in 0..(30_000.0 / DT) as usize {
        w.step(DT);
        if i % (30 * S100) == 30 * S100 - 1 && i >= 60 * S100 {
            checks.push((w.metrics().gait_hz(), w.metrics().wavelength_bl()));
        }
        if i % S100 == 0 {
            prog.update(&w);
            hist.push(prog.p);
            if hist.len() > 30 {
                quiet = quiet.min(hist[hist.len() - 1] - hist[hist.len() - 31]);
            }
            let m = w.muscle();
            for k in 4..20 {
                dors[k].push(m[2 * k]);
                vent[k].push(m[2 * k + 1]);
            }
            post.push(w.body());
            maxk.push(w.body().curvature().iter().fold(0.0f32, |a, b| a.max(b.abs())));
        }
    }
    let speed = prog.p / 30.0;
    let m = w.metrics();
    let (dir, p2p) = (m.wave_dir(), m.osc_p2p());
    // median over the checkpoints, so one lucky window cannot carry a bursty gait; spread punishes burstiness
    let med = |mut v: Vec<f32>| {
        v.sort_by(|a, b| a.total_cmp(b));
        v[v.len() / 2]
    };
    let wls: Vec<f32> = checks.iter().map(|c| if c.1 > 0.0 { c.1 } else { 2.5 }).collect();
    let wl = med(wls.clone());
    let wl_spread = wls.iter().cloned().fold(f32::MIN, f32::max) - wls.iter().cloned().fold(f32::MAX, f32::min);
    let hz = med(checks.iter().map(|c| c.0).collect());
    let pair = post.report().pair_ratio;
    let anti = (4..20).map(|k| pearson(&dors[k], &vent[k])).sum::<f32>() / 16.0;
    let mean_k = maxk.iter().sum::<f32>() / maxk.len() as f32;
    let cv = (maxk.iter().map(|x| (x - mean_k).powi(2)).sum::<f32>() / maxk.len() as f32).sqrt() / mean_k.max(1e-3);
    let finite = w.v().iter().all(|v| v.is_finite()) && w.body().x.iter().all(|v| v.is_finite());
    w.poke(Site::Head);
    let (rev, ava) = backward_window(&mut w, 12.0);

    // Run B: AVA ablated, settle, poke: must not reverse.
    let mut wb = World::with_params(seed, wp);
    for n in ["AVAL", "AVAR"] {
        let i = wb.neuron_index(n).unwrap();
        wb.ablate(i);
    }
    run_ms(&mut wb, 60_000.0);
    wb.poke(Site::Head);
    let (rev_ablated, _) = backward_window(&mut wb, 12.0);

    // Run C: chemotaxis must survive the fit (food 2 BL away, 60 degrees off the heading).
    let food = (1.0f32, 1.7f32);
    let start_d = food.0.hypot(food.1);
    let mut wc = World::with_params(seed, wp);
    wc.set_food(food.0, food.1, true);
    let mut closest = f32::MAX;
    for i in 0..(90_000.0 / DT) as usize {
        wc.step(DT);
        if i % S100 == 0 {
            let h = wc.body().head();
            closest = closest.min((h.0 - food.0).hypot(h.1 - food.1));
        }
    }
    let chemo_pen = ((closest / start_d - 0.4).max(0.0) * 40.0).min(20.0);

    let s = if !finite {
        -100.0
    } else if p2p < 0.5 {
        -150.0 + p2p
    } else if hz == 0.0 {
        -146.0 + p2p.min(6.0) * 0.2
    } else {
        // distance from the real worm, capped so a crawling-but-off-target worm still beats a dead one
        let data_pen = (4.0 * (hz / REAL_HZ).ln().powi(2)
            + soft_z2((speed - REAL_SPEED_BL_S) / 0.07)
            + soft_z2((if wl > 0.0 { wl } else { 2.5 } - REAL_WAVELENGTH_BL) / 0.12)
            + ((0.8 - pair).max(0.0) / 0.2).powi(2)
            + (wl_spread / 0.3).powi(2))
        .min(30.0);
        -data_pen - chemo_pen
            - if dir == 1.0 { 0.0 } else { 4.0 }
            - ((8.0 - p2p).max(0.0) / 3.0).powi(2)
            - ((p2p - 12.0).max(0.0) / 1.5).powi(2)
            - ((mean_k - 8.0).max(0.0) / 0.7).powi(2) // curvature riding the joint-angle clamp is a degenerate gait
            - (anti + 0.3).max(0.0) * 10.0
            - (cv - 0.3).max(0.0) * 8.0
            - (quiet.min(1.0) - 0.2).min(0.0).abs() * 15.0
            - ((rev + 0.3).max(0.0) * 25.0).min(60.0)
            - ((-40.0 - ava).max(0.0) / 10.0)
            - (-0.05 - rev_ablated).max(0.0) * 25.0
    };
    Outcome { score: s, hz, speed, dir, p2p, anti, cv, rev, rev_ablated, quiet, ava, wl, pair }
}

fn to_params(x: &[f32]) -> WorldParams {
    let mut wp = WorldParams::default();
    for ((key, lo, hi, _), xi) in SPACE.iter().zip(x) {
        let v = (lo.ln() + xi.clamp(0.0, 1.0) * (hi.ln() - lo.ln())).exp();
        wp.set(key, v);
    }
    wp
}

fn from_start() -> Vec<f32> {
    let cur = WorldParams::default();
    SPACE
        .iter()
        .map(|(k, lo, hi, s)| {
            let v = cur.get(k).filter(|v| *v > 0.0).unwrap_or(*s);
            ((v.ln() - lo.ln()) / (hi.ln() - lo.ln())).clamp(0.02, 0.98)
        })
        .collect()
}

pub fn tune(generations: usize, pop: usize, out_path: &str) {
    let d = SPACE.len();
    let mut mean = from_start();
    let mut sigma = vec![0.3f32; d];
    let mut rng = Rng::new(12345);
    let mut best: Option<(f32, Vec<f32>)> = None;
    for g in 0..generations {
        let cands: Vec<Vec<f32>> = (0..pop)
            .map(|i| {
                if g == 0 && i == 0 {
                    mean.clone()
                } else {
                    (0..d).map(|k| (mean[k] + sigma[k] * rng.normal()).clamp(0.0, 1.0)).collect()
                }
            })
            .collect();
        let mut scored: Vec<(f32, Vec<f32>, Outcome)> = cands
            .into_par_iter()
            .map(|x| {
                let wp = to_params(&x);
                let rs = [score(wp, 1), score(wp, 2), score(wp, 3)];
                let mean = rs.iter().map(|r| r.score).sum::<f32>() / 3.0;
                let worst = rs.iter().map(|r| r.score).fold(f32::MAX, f32::min);
                let mut o = *rs.iter().min_by(|a, b| a.score.total_cmp(&b.score)).unwrap();
                o.score = 0.5 * mean + 0.5 * worst;
                (o.score, x, o)
            })
            .collect();
        scored.sort_by(|a, b| b.0.total_cmp(&a.0));
        let elite = (pop / 4).max(2);
        for k in 0..d {
            let m = scored[..elite].iter().map(|s| s.1[k]).sum::<f32>() / elite as f32;
            let v = scored[..elite].iter().map(|s| (s.1[k] - m).powi(2)).sum::<f32>() / elite as f32;
            mean[k] = m;
            sigma[k] = (v.sqrt() * 1.15).max(0.02);
        }
        {
            let elite_txt: String = scored.iter().take(5).map(|s| format!("// score {:.2}
{}", s.0, to_params(&s.1).to_flat())).collect();
            std::fs::write(format!("{out_path}.elite"), elite_txt).ok();
        }
        let top = &scored[0];
        if best.as_ref().map_or(true, |b| top.0 > b.0) {
            best = Some((top.0, top.1.clone()));
            std::fs::write(out_path, to_params(&top.1).to_flat()).expect("write tuned.json");
        }
        let o = top.2;
        println!(
            "gen {g:2}: best {:7.2} wl {:.2} pair {:.2} hz {:.2} spd {:+.3} dir {:+.0} p2p {:4.1} anti {:+.2} cv {:.2} quiet {:+.2} rev {:+.2} ava {:+.0} abl {:+.2} | sigma {:.3} | ever {:.2}",
            top.0, o.wl, o.pair, o.hz, o.speed, o.dir, o.p2p, o.anti, o.cv, o.quiet, o.rev, o.ava, o.rev_ablated,
            sigma.iter().sum::<f32>() / d as f32,
            best.as_ref().unwrap().0
        );
    }
    if let Some((s, x)) = best {
        println!("best score {s:.2}\n{}", to_params(&x).to_flat());
    }
}

/// Score the embedded tuned parameters on seeds 1-3 (sanity check for the search start).
pub fn print_scores() {
    let wp = WorldParams::default();
    for seed in 1..=3 {
        let o = score(wp, seed);
        println!(
            "seed {seed}: score {:.2} wl {:.2} pair {:.2} hz {:.2} spd {:+.3} dir {:+.0} p2p {:.1} anti {:+.2} cv {:.2} quiet {:+.2} rev {:+.2} ava {:+.0} abl {:+.2}",
            o.score, o.wl, o.pair, o.hz, o.speed, o.dir, o.p2p, o.anti, o.cv, o.quiet, o.rev, o.ava, o.rev_ablated
        );
    }
    let x = from_start();
    let back = to_params(&x);
    println!("start vector round-trips to tau_adapt {} g_adapt {} (embedded: {} {})", back.net.tau_adapt, back.net.g_adapt, wp.net.tau_adapt, wp.net.g_adapt);
}
