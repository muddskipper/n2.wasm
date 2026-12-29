mod diag;
mod literature;
#[cfg(feature = "page")]
mod paper;
#[cfg(feature = "posture")]
mod tune;
use celegan_core::world::{Site, World, WorldParams};

fn class_mean(w: &World, pre: &str) -> f32 {
    let (mut s, mut n) = (0.0, 0);
    for i in 0..302 {
        let name = w.neuron_name(i);
        if name.starts_with(pre) && name[pre.len()..].chars().all(|c| c.is_ascii_digit() || (pre.len() == 3 && (c == 'L' || c == 'R'))) {
            s += w.v()[i];
            n += 1;
        }
    }
    if n == 0 { f32::NAN } else { s / n as f32 }
}

fn probe(seconds: f32, poke_at: Option<f32>, overrides: &[String]) {
    let mut wp = WorldParams::default();
    for o in overrides {
        let (k, v) = o.split_once('=').expect("key=value");
        assert!(wp.set(k, v.parse().unwrap()), "unknown key {k}");
    }
    let mut w = World::with_params(1, wp);
    let dt = 0.1f32;
    let mut t_print = 0.0;
    let steps = (seconds * 1000.0 / dt) as usize;
    for i in 0..steps {
        let t = i as f32 * dt / 1000.0;
        if poke_at.is_some_and(|p| (t - p).abs() < dt / 2000.0) {
            w.poke(Site::Head);
        }
        w.step(dt);
        if t >= t_print {
            t_print += 2.0;
            let m = w.metrics();
            let drv = w.drive().iter().fold(0.0f32, |a, b| a.max(b.abs()));
            let curv = w.body().curvature().iter().fold(0.0f32, |a, b| a.max(b.abs()));
            println!(
                "t={t:5.1}s spd={:+.3} hz={:.2} wl={:.2} dir={:+.0} |drv|={drv:.2} |curv|={curv:.2} | AVA={:.0} AVB={:.0} DB={:.0} VB={:.0} DA={:.0} VA={:.0} DD={:.0} VD={:.0}",
                m.speed_bl_s(), m.gait_hz(), m.wavelength_bl(), m.wave_dir(), class_mean(&w, "AVA"), class_mean(&w, "AVB"),
                class_mean(&w, "DB"), class_mean(&w, "VB"), class_mean(&w, "DA"), class_mean(&w, "VA"),
                class_mean(&w, "DD"), class_mean(&w, "VD"));
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(|s| s.as_str()) {
        Some("probe") => {
            let secs = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(30.0);
            let poke = args.get(3).and_then(|s| s.parse().ok());
            let ov: Vec<String> = args.iter().skip(4).cloned().collect();
            probe(secs, poke, &ov)
        }
        Some("record") => {
            let secs = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(40.0);
            let out = args.get(3).cloned().expect("output path");
            let poke = args.get(4).and_then(|s| s.parse().ok());
            let ov: Vec<String> = args.iter().skip(5).cloned().collect();
            record(secs, &out, poke, &ov)
        }
        #[cfg(feature = "posture")]
        Some("tune") => {
            let gens = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(20);
            let pop = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(48);
            let out = args.get(4).cloned().unwrap_or_else(|| "core/data/tuned.json".into());
            tune::tune(gens, pop, &out)
        }
        Some("dtstudy") => dtstudy(),
        Some("chemo") => chemo(),
        Some("literature") => literature::run(),
        #[cfg(feature = "page")]
        Some("paper") => paper::go(args.get(2).expect("output folder"), args.get(3).map(|s| s.as_str())),
        Some("signs") => diag::signs(args.get(2).expect("edge list path")),
        Some("command") => diag::command(),
        Some("hold") => diag::hold(),
        Some("regime") => {
            let n = |i: usize, d: usize| args.get(i).and_then(|s| s.parse().ok()).unwrap_or(d);
            diag::regime(n(2, 5), n(3, 40), n(4, 1) as u64, args.get(5).expect("output path"))
        }
        Some("script") => diag::script(),
        Some("food") => {
            let n = |i: usize, d: f32| args.get(i).and_then(|s| s.parse().ok()).unwrap_or(d);
            diag::food(args.get(2).expect("params.json"), n(3, 16.0) as u64, n(4, 1.0) as u64, n(5, 0.0))
        }
        Some("gait") => diag::gait(args.get(2).expect("params.json")),
        Some("refine") => {
            let n = |i: usize, d: usize| args.get(i).and_then(|s| s.parse().ok()).unwrap_or(d);
            diag::refine(args.get(2).expect("in.json"), n(3, 10), n(4, 40), n(5, 1) as u64, args.get(6).expect("out.json"))
        }
        Some("sync") => diag::sync(args.get(2).expect("params.json")),
        Some("timing") => {
            let n = |i: usize, d: usize| args.get(i).and_then(|s| s.parse().ok()).unwrap_or(d);
            diag::timing(args.get(2).expect("params.json"), n(3, 400), n(4, 1) as u64, args.get(5).expect("out dir"))
        }
        Some("plateau") => diag::plateau(args.get(2).expect("params.json")),
        Some("avatrace") => diag::avatrace(args.get(2).expect("params.json")),
        Some("joint") => {
            let n = |i: usize, d: usize| args.get(i).and_then(|s| s.parse().ok()).unwrap_or(d);
            diag::joint(args.get(2).expect("in.json"), n(3, 10), n(4, 40), n(5, 1) as u64, args.get(6).expect("out.json"))
        }
        Some("flip") => diag::flip(&args[2..]),
        Some("foodsteer") => {
            let n = |i: usize, d: u64| args.get(i).and_then(|s| s.parse().ok()).unwrap_or(d);
            diag::foodsteer(args.get(2).expect("params.json"), n(3, 16), n(4, 11))
        }
        Some("touchgrid") => diag::touchgrid(args.get(2).expect("params.json")),
        Some("touchtrace") => diag::touchtrace(args.get(2).expect("params.json"), args.get(3).and_then(|s| s.parse().ok()).unwrap_or(0.0)),
        Some("free") => {
            let n = |i: usize, d: u64| args.get(i).and_then(|s| s.parse().ok()).unwrap_or(d);
            diag::free(args.get(2).expect("params.json"), n(3, 16), n(4, 27))
        }
        Some("fires") => diag::fires(args.get(2).expect("params.json")),
        Some("command_fit") => {
            let n = |i: usize, d: usize| args.get(i).and_then(|s| s.parse().ok()).unwrap_or(d);
            diag::command_fit(args.get(2).expect("in.json"), n(3, 8), n(4, 60), n(5, 1) as u64, args.get(6).expect("out.json"))
        }
        Some("thermo") => diag::thermo(args.get(2).expect("params.json")),
        Some("twin") => diag::twin(args.get(2).expect("params.json"), args.get(3).and_then(|s| s.parse().ok()).unwrap_or(48)),
        Some("quietgrid") => diag::quietgrid(args.get(2).expect("params.json")),
        Some("touchscore") => diag::touchscore(args[2].parse().expect("starts"), args[3].parse().expect("first seed"), &args[4..]),
        Some("jerk") => diag::jerk(args.get(2).expect("old params"), args.get(3).expect("new params")),
        Some("film") => diag::film(&args[2], args[3].parse().expect("head_wave"), args[4].parse().expect("trim"), args.get(5).and_then(|s| s.parse().ok()).unwrap_or(1)),
        Some("diag") => diag::run(args.get(2).map(|s| s.as_str())),
        #[cfg(feature = "posture")]
        Some("score") => tune::print_scores(),
        #[cfg(feature = "posture")]
        Some("posture") => posture_cmd(),
        Some("steps") => steps_table(args.get(2).and_then(|s| s.parse().ok()).unwrap_or(3.0)),
        _ => eprintln!("usage: bench steps [seconds] | bench probe [seconds] [poke_at_s] [key=value..] | bench tune [generations] [pop] [out.json]"),
    }
}

/// Record a replayable run as JSON: `bench record <seconds> <out.json> [poke_at_s|x] [key=value..]`.
fn record(seconds: f32, out: &str, poke_at: Option<f32>, overrides: &[String]) {
    let mut wp = WorldParams::default();
    for o in overrides {
        let (k, v) = o.split_once('=').expect("key=value");
        assert!(wp.set(k, v.parse().unwrap()), "unknown key {k}");
    }
    let mut w = World::with_params(1, wp);
    let dt = 0.1f32;
    let fps = 30.0f32;
    let per_frame = (1000.0 / fps / dt) as usize;
    let nframes = (seconds * fps) as usize;
    let probes = ["AVAL", "AVBL", "DB4", "VB4", "DA4", "VA4", "DD3", "VD5"];
    let pidx: Vec<usize> = probes.iter().map(|n| w.neuron_index(n).expect("probe neuron")).collect();
    let mut s = String::from("{\"fps\":30,\"probes\":[");
    s += &probes.iter().map(|p| format!("\"{p}\"")).collect::<Vec<_>>().join(",");
    s += "],\"frames\":[";
    let mut poked = false;
    for f in 0..nframes {
        let t = f as f32 / fps;
        if !poked && poke_at.is_some_and(|p| t >= p) {
            w.poke(Site::Head);
            poked = true;
        }
        for _ in 0..per_frame {
            w.step(dt);
        }
        let b = w.body();
        let m = w.metrics();
        let curv = b.curvature();
        let fmt = |a: &[f32]| a.iter().map(|v| format!("{v:.4}")).collect::<Vec<_>>().join(",");
        let volts: Vec<f32> = pidx.iter().map(|&i| w.v()[i]).collect();
        if f > 0 {
            s.push(',');
        }
        s += &format!(
            "{{\"t\":{t:.3},\"x\":[{}],\"y\":[{}],\"k\":[{}],\"v\":[{}],\"spd\":{:.3},\"hz\":{:.3},\"dir\":{:.0},\"poke\":{}}}",
            fmt(&b.x), fmt(&b.y), fmt(&curv), fmt(&volts), m.speed_bl_s(), m.gait_hz(), m.wave_dir(),
            (poked && t < poke_at.unwrap_or(0.0) + 0.3) as u8
        );
    }
    s += "]}";
    std::fs::write(out, s).expect("write recording");
    println!("recorded {nframes} frames to {out}");
}

/// Throughput of the neural step (single thread). Prints steps/s and the maximum real-time factor
/// (`steps/s / 10_000`, since real time at dt = 0.1 ms is 10,000 steps per second).
fn steps_table(seconds: f32) {
    use celegan_core::connectome::{Connectome, N_NEURONS};
    use celegan_core::neurons::{Network, Params};
    use std::time::Instant;

    let c = Connectome::embedded();
    let measure = |label: &str, fast: bool| {
        let mut net = Network::new(&c, Params::default(), 1);
        net.set_fast_math(fast);
        if std::env::var("NONOISE").is_ok() {
            net.noise_enabled(false);
        }
        let i_ext = vec![0.0f32; N_NEURONS];
        for _ in 0..20_000 {
            net.step(0.1, &i_ext); // warm up + settle
        }
        let t0 = Instant::now();
        let mut n = 0u64;
        while t0.elapsed().as_secs_f32() < seconds {
            for _ in 0..2_000 {
                net.step(0.1, &i_ext);
            }
            n += 2_000;
        }
        let sps = n as f64 / t0.elapsed().as_secs_f64();
        println!("{label:<34} {:>12.0} steps/s   max timescale {:>7.1}x", sps, sps / 10_000.0);
        sps
    };
    println!("neural step, dt = 0.1 ms, 302 neurons, single thread");
    let exact = measure("csr, exact exp/sigmoid", false);
    let fast = measure("csr, fast exp/sigmoid", true);
    println!("fast-math speed-up: {:.2}x", fast / exact);

    // Kernel-only comparison of the connectivity product: sparse CSR vs a dense matvec.
    let s: Vec<f32> = (0..N_NEURONS).map(|i| 0.03 + 0.001 * (i % 7) as f32).collect();
    let mut dense = vec![0.0f32; N_NEURONS * N_NEURONS];
    for i in 0..N_NEURONS {
        for k in c.chem.row(i) {
            dense[i * N_NEURONS + c.chem.col[k] as usize] = c.chem.w[k];
        }
    }
    let reps = 20_000;
    let t0 = Instant::now();
    let mut sink = 0.0f32;
    for _ in 0..reps {
        for i in 0..N_NEURONS {
            let mut a = 0.0f32;
            for k in c.chem.row(i) {
                a += c.chem.w[k] * s[c.chem.col[k] as usize];
            }
            sink += a;
        }
    }
    let csr_us = t0.elapsed().as_secs_f64() / reps as f64 * 1e6;
    let t0 = Instant::now();
    for _ in 0..reps {
        for i in 0..N_NEURONS {
            let row = &dense[i * N_NEURONS..(i + 1) * N_NEURONS];
            let mut acc = [0.0f32; 8];
            for (rc, sc) in row.chunks_exact(8).zip(s.chunks_exact(8)) {
                for l in 0..8 {
                    acc[l] += rc[l] * sc[l];
                }
            }
            sink += acc.iter().sum::<f32>();
        }
    }
    let dense_us = t0.elapsed().as_secs_f64() / reps as f64 * 1e6;
    println!("chemical product only: csr {csr_us:.2} us/step, dense {dense_us:.2} us/step ({:.1}x {}) [{sink:.0}]",
        if dense_us > csr_us { dense_us / csr_us } else { csr_us / dense_us },
        if dense_us > csr_us { "slower" } else { "faster" });

    // How often is a presynaptic gate near silent? (Why a skip-silent mask cannot help.)
    let mut net = Network::new(&c, Params::default(), 1);
    let i_ext = vec![0.0f32; N_NEURONS];
    for _ in 0..50_000 {
        net.step(0.1, &i_ext);
    }
    let quiet = net.s.iter().filter(|&&x| x < 0.05).count();
    println!("gates below 0.05 (resting gate is {:.3}): {quiet} of {N_NEURONS}", net.s.iter().cloned().fold(f32::MAX, f32::min));
}

/// Does a larger integration step change the behaviour? Same seeds and parameters at several dt;
/// compares gait metrics after a 25 s settle, and prints single-thread throughput.
fn dtstudy() {
    use rayon::prelude::*;
    use std::time::Instant;
    let dts = [0.1f32, 0.2, 0.25, 0.5, 1.0];
    for &dt in &dts {
        let rows: Vec<(f32, f32, f32, f32, f64)> = (1..=6u64)
            .into_par_iter()
            .map(|seed| {
                let mut w = World::new(seed);
                let t0 = Instant::now();
                let n = (25_000.0 / dt) as usize;
                for _ in 0..n {
                    w.step(dt);
                }
                let el = t0.elapsed().as_secs_f64();
                let m = w.metrics();
                (m.gait_hz(), m.speed_bl_s(), m.wavelength_bl(), m.osc_p2p(), n as f64 / el)
            })
            .collect();
        let avg = |f: fn(&(f32, f32, f32, f32, f64)) -> f64| rows.iter().map(f).sum::<f64>() / rows.len() as f64;
        println!(
            "dt {dt:4.2} ms | hz {:.3} | speed {:.3} | wavelength {:.2} | p2p {:.2} | {:.0}k steps/s/thread (x{:.1} real time)",
            avg(|r| r.0 as f64), avg(|r| r.1 as f64), avg(|r| r.2 as f64), avg(|r| r.3 as f64),
            avg(|r| r.4) / 1000.0, avg(|r| r.4) * dt as f64 / 1000.0
        );
        for r in &rows {
            print!("   [{:.2} {:.2} {:.2}]", r.0, r.1, r.2);
        }
        println!();
    }
}

/// How well do shapes fit the real posture space (Stephens 2008 eigenworms)? Synthetic travelling
/// waves at several wavelengths, then the simulated worm.
#[cfg(feature = "posture")]
fn posture_cmd() {
    use celegan_core::body::{Body, NSEG};
    use celegan_core::posture::PostureAccumulator;
    println!("synthetic sine waves (tangent angle amplitude 1 rad):");
    for lambda in [0.4f32, 0.5, 0.65, 0.8, 1.0, 1.3, 1.8, 2.5] {
        let mut acc = PostureAccumulator::new();
        for i in 0..60 {
            let mut b = Body::new();
            let (mut x, mut y) = (0.0f32, 0.0f32);
            for k in 0..NSEG {
                let a = (std::f32::consts::TAU * (k as f32 / NSEG as f32 / lambda - i as f32 / 60.0)).sin();
                x += a.cos() / NSEG as f32;
                y += a.sin() / NSEG as f32;
                b.x[k] = x;
                b.y[k] = y;
            }
            acc.push(&b);
        }
        let r = acc.report();
        println!("  lambda {lambda:.2}: capture4 {:.2} capture7 {:.2} wave_overlap {:.2} top2 {:.2} ratio {:.2}", r.capture4, r.capture7, r.wave_overlap, r.top2_share, r.pair_ratio);
    }
    let mut w = World::new(1);
    for _ in 0..250_000 {
        w.step(0.1);
    }
    let mut acc = PostureAccumulator::new();
    for i in 0..200_000 {
        w.step(0.1);
        if i % 1000 == 0 {
            acc.push(w.body());
        }
    }
    let r = acc.report();
    let m = w.metrics();
    println!("simulated worm: wavelength {:.2}  hz {:.2}  speed {:.2}", m.wavelength_bl(), m.gait_hz(), m.speed_bl_s());
    println!("  capture4 {:.2} capture7 {:.2} wave_overlap {:.2} top2 {:.2} ratio {:.2}", r.capture4, r.capture7, r.wave_overlap, r.top2_share, r.pair_ratio);
}

/// Closest approach to food (fraction of the start distance) after 120 s, per seed and step size.
fn chemo() {
    use rayon::prelude::*;
    let food = (1.0f32, 1.7f32);
    let start = food.0.hypot(food.1);
    for dt in [0.1f32, 0.25, 0.5] {
        let r: Vec<f32> = (1..=8u64)
            .into_par_iter()
            .map(|seed| {
                let mut w = World::new(seed);
                w.set_food(food.0, food.1, true);
                let mut closest = f32::MAX;
                let per = (100.0 / dt) as usize;
                for i in 0..(120_000.0 / dt) as usize {
                    w.step(dt);
                    if i % per == 0 {
                        let h = w.body().head();
                        closest = closest.min((h.0 - food.0).hypot(h.1 - food.1));
                    }
                }
                closest / start
            })
            .collect();
        println!("dt {dt}: closest/start {:?}  hits(<0.5) {}/8", r.iter().map(|x| (x * 100.0).round() / 100.0).collect::<Vec<_>>(), r.iter().filter(|&&x| x < 0.5).count());
    }
}
