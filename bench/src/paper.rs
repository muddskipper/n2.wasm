//! Every simulation number and figure trace in `docs/how-it-works.md` that is not in another command, measured on the
//! worm the page shows. Run with `cargo run -p bench --release --features page -- paper <out dir>`.

use celegan_core::neurons::Rng;
use celegan_core::world::{Site, Thermal, World, WorldParams};
use rayon::prelude::*;
use std::fmt::Write as _;

const DT: f32 = 0.25; // as the page
const N: usize = 302;

fn run(w: &mut World, secs: f32) {
    for _ in 0..(secs * 1000.0 / DT).round() as usize {
        w.step(DT);
    }
}
fn mean(x: &[f32]) -> f32 {
    x.iter().sum::<f32>() / x.len().max(1) as f32
}
/// A worm after the page's hidden 8 s. `smooth` = the crawl of Section 5.4, `layer` = Section 5.3.
fn start(seed: u64, p: WorldParams, smooth: bool, layer: bool, set: impl Fn(&mut World)) -> World {
    let mut w = World::with_params(seed, p);
    w.set_glide(smooth);
    set(&mut w);
    run(&mut w, 8.0);
    w.set_deciding(layer);
    w
}
fn act(w: &World) -> [f32; N] {
    let mut a = [0.0; N];
    w.activation(&mut a);
    a
}

/// Mean speed, bend rate and wavelength by the page's own meter, sampled once a second; reversals; and distance the center
/// ends up from where it began.
fn meter(w: &mut World, secs: usize) -> [f32; 5] {
    let (mut v, mut hz, mut wl) = (vec![], vec![], vec![]);
    let (r0, c0) = (w.metrics_vector()[6], w.body().center());
    for _ in 0..secs {
        run(w, 1.0);
        let m = w.metrics();
        v.push(m.speed_bl_s());
        if m.gait_hz() > 0.0 { hz.push(m.gait_hz()) }
        if m.wavelength_bl() > 0.0 { wl.push(m.wavelength_bl()) }
    }
    wl.sort_by(f32::total_cmp);
    let c = w.body().center();
    [mean(&v), mean(&hz), wl.get(wl.len() / 2).copied().unwrap_or(0.0), w.metrics_vector()[6] - r0, (c.0 - c0.0).hypot(c.1 - c0.1)]
}
fn show(label: &str, r: &[[f32; 5]]) {
    let m = |i: usize| mean(&r.iter().map(|x| x[i]).collect::<Vec<_>>());
    println!("{label:<44} {:.3} BL/s  {:.3} Hz  {:.2} BL  reversals {}  net {:.2} BL", m(0), m(1), m(2), r.iter().map(|x| x[3]).sum::<f32>(), m(4));
}

fn crawl() {
    let p = WorldParams::default();
    let go = |seeds: u64, secs: usize, p: WorldParams, smooth: bool, layer: bool, set: &(dyn Fn(&mut World) + Sync)| -> Vec<[f32; 5]> {
        (1..=seeds).into_par_iter().map(|k| { let mut w = start(k, p, smooth, layer, set); run(&mut w, 12.0); meter(&mut w, secs) }).collect()
    };
    show("page worm, 16 x 120 s", &go(16, 120, p, true, true, &|_| {}));
    show("smooth, no layer, 4 x 40 s", &go(4, 40, p, true, false, &|_| {}));
    show("first version, no layer, 4 x 40 s", &go(4, 40, p, false, false, &|_| {}));
    let with = |f: &dyn Fn(&mut WorldParams)| { let mut q = p; f(&mut q); q };
    show("  smooth, no proprioception", &go(4, 40, with(&|q| q.proprio_gain = 0.0), true, false, &|_| {}));
    show("  smooth, no motor rhythm", &go(4, 40, with(&|q| { q.net.g_plat = 0.0; q.net.g_adapt = 0.0 }), true, false, &|_| {}));
    show("  smooth, sensing distance 0", &go(4, 40, with(&|q| q.proprio_lag = 0.0), true, false, &|_| {}));
    show("  smooth, no constant AVB push", &go(4, 40, with(&|q| q.bias_avb = 0.0), true, false, &|_| {}));
    show("  smooth, no head swing", &go(4, 40, p, true, false, &|w| w.glide.as_mut().unwrap().head_wave = 0.0));
    for dir in [("smooth", 0.4993f32), ("lag 0", 0.0)] {
        let d: Vec<f32> = (1..=4u64).into_par_iter().map(|k| { let mut w = start(k, with(&|q| q.proprio_lag = dir.1), true, false, |_| {}); run(&mut w, 30.0); w.metrics().wave_dir() }).collect();
        println!("  wave direction, {}: {d:?} (+1 = head to tail)", dir.0);
    }
    // size of the head's swing: spread of the angle of the first link against the body axis
    for (label, hw) in [("on", 0.88f32), ("off", 0.0)] {
        let mut w = start(1, p, true, false, |w| w.glide.as_mut().unwrap().head_wave = hw);
        run(&mut w, 12.0);
        let k: Vec<[f32; 24]> = (0..400).map(|_| { run(&mut w, 0.1); w.body().curvature() }).collect();
        let sd = |i: usize| { let m = mean(&k.iter().map(|c| c[i]).collect::<Vec<_>>()); (mean(&k.iter().map(|c| (c[i] - m).powi(2)).collect::<Vec<_>>())).sqrt() };
        println!("  head swing {label}: bend spread (1/BL) at segments 2, 5, 9, 14, 20: {:.2} {:.2} {:.2} {:.2} {:.2}", sd(2), sd(5), sd(9), sd(14), sd(20));
    }
    for dt in [0.1f32, 0.25, 0.5] {
        let mut w = World::with_params(1, p);
        w.set_noise(false);
        for _ in 0..(8000.0 / dt).round() as usize { w.step(dt) }
        w.set_deciding(false);
        for _ in 0..(42_000.0 / dt).round() as usize { w.step(dt) }
        let m = w.metrics();
        println!("step {dt:.2} ms at 50 s: {:.3} Hz  {:.3} BL/s  {:.2} BL", m.gait_hz(), m.speed_bl_s(), m.wavelength_bl());
    }
}

/// How many neurons are stuck on, and how many move, over 30 s.
fn stuck(out: &str) {
    let mut csv = String::from("name,mean,min,max\n");
    for (label, smooth, layer) in [("page worm", true, true), ("smooth, no layer", true, false), ("first version", false, false)] {
        let mut w = start(1, WorldParams::default(), smooth, layer, |_| {});
        run(&mut w, 12.0);
        let (mut lo, mut hi, mut sum) = ([1.0f32; N], [0.0f32; N], [0.0f32; N]);
        for _ in 0..600 {
            run(&mut w, 0.05);
            for (i, a) in act(&w).into_iter().enumerate() { lo[i] = lo[i].min(a); hi[i] = hi[i].max(a); sum[i] += a / 600.0 }
        }
        println!("{label}: {} above 0.9 the whole time, {} below 0.1 the whole time, {} swing by more than 0.2", lo.iter().filter(|x| **x > 0.9).count(), hi.iter().filter(|x| **x < 0.1).count(), (0..N).filter(|&i| hi[i] - lo[i] > 0.2).count());
        if smooth && layer { for i in 0..N { let _ = writeln!(csv, "{},{:.4},{:.4},{:.4}", w.neuron_name(i), sum[i], lo[i], hi[i]); } }
    }
    std::fs::write(format!("{out}/stuck.csv"), csv).unwrap();
}

/// 60 s of the page worm, 20 frames a second: posture, bends, activations, AVB, pace and state.
fn trace(out: &str) {
    for (file, seed, smooth, layer) in [("page", 1u64, true, true), ("plain", 1, true, false), ("first", 1, false, false)] {
        let mut w = start(seed, WorldParams::default(), smooth, layer, |_| {});
        let avb = [w.neuron_index("AVBL").unwrap(), w.neuron_index("AVBR").unwrap()];
        let mut s = String::from("t,state,pace,avb");
        for p in ["x", "y", "k", "a"] { for i in 0..if p == "a" { N } else { 24 } { let _ = write!(s, ",{p}{i}"); } }
        s.push('\n');
        for f in 0..1200 {
            let _ = write!(s, "{:.2},{},{:.3},{:.2}", f as f32 * 0.05, w.deciding().map_or(-1, |d| d.state as i32), w.pace(), 0.5 * (w.v()[avb[0]] + w.v()[avb[1]]));
            for v in w.body().x.iter().chain(&w.body().y).chain(&w.body().curvature()).chain(&act(&w)) { let _ = write!(s, ",{v:.4}"); }
            s.push('\n');
            run(&mut w, 0.05);
        }
        std::fs::write(format!("{out}/trace-{file}.csv"), s).unwrap();
    }
}

/// The head's scripted swing off, in the worm exactly as shown (layer on): does it still go forward?
fn nohead(out: &str) {
    let r: Vec<[f32; 5]> = (1..=8u64).into_par_iter().map(|k| { let mut w = start(k, WorldParams::default(), true, true, |w| w.glide.as_mut().unwrap().head_wave = 0.0); run(&mut w, 12.0); meter(&mut w, 60) }).collect();
    println!("as shown but no head swing, 8 x 60 s, mean speeds: {:.2?}", r.iter().map(|x| x[0]).collect::<Vec<_>>());
    let mut s = String::from("arm,t");
    for i in 0..24 { let _ = write!(s, ",k{i}"); }
    s += ",cx,cy\n";
    for (arm, hw) in [("on", 0.88f32), ("off", 0.0)] {
        let mut w = start(1, WorldParams::default(), true, false, |w| w.glide.as_mut().unwrap().head_wave = hw);
        run(&mut w, 12.0);
        for f in 0..400 {
            let _ = write!(s, "{arm},{:.2}", f as f32 * 0.05);
            for v in w.body().curvature() { let _ = write!(s, ",{v:.3}"); }
            let c = w.body().center();
            let _ = writeln!(s, ",{:.4},{:.4}", c.0, c.1);
            run(&mut w, 0.05);
        }
    }
    std::fs::write(format!("{out}/head.csv"), s).unwrap();
}

/// Food 2.5 BL away at a random bearing for 120 s, with and without the steering formula; paths for the figure.
fn food(out: &str) {
    let mut s = String::from("steer,seed,t,dx,dy,ate\n");
    for steer in [-60.0f32, 0.0] {
        let r: Vec<(bool, String)> = (1..=12u64).into_par_iter().map(|k| {
            let b = Rng::new(5000 + k).uniform() * std::f32::consts::TAU;
            let mut w = start(k, WorldParams::default(), true, true, |w| w.shortcuts.food_steer = steer);
            run(&mut w, 12.0);
            let h = w.body().head();
            let f = (h.0 + 2.5 * b.cos(), h.1 + 2.5 * b.sin());
            w.set_food(f.0, f.1, true);
            let (mut ate, mut o) = (false, String::new());
            for i in 0..240 {
                let h = w.body().head();
                ate |= w.eating();
                let _ = writeln!(o, "{steer},{k},{:.1},{:.4},{:.4},{}", i as f32 * 0.5, h.0 - f.0, h.1 - f.1, ate as u8);
                run(&mut w, 0.5);
            }
            (ate, o)
        }).collect();
        println!("food steering {steer}: {} of 12 reach and eat it", r.iter().filter(|x| x.0).count());
        for x in r { s += &x.1 }
    }
    std::fs::write(format!("{out}/food.csv"), s).unwrap();
}

/// Temperature: 8 starts at 20 degC, 1 degC per BL, three set-ups; mean miss over 100-200 s.
fn heat(out: &str) {
    let mut s = String::from("steer,setup,seed,t,temp\n");
    for steer in [-20.0f32, 0.0] {
        for (n, (gx, gy, tc)) in [(1.0f32, 0.0f32, 22.0f32), (0.0, 1.0, 22.0), (1.0, 0.0, 18.0)].into_iter().enumerate() {
            let r: Vec<(f32, f32, String)> = (1..=8u64).into_par_iter().map(|k| {
                let mut w = start(k, WorldParams::default(), true, true, |w| w.shortcuts.thermo_steer = steer);
                let h = w.body().head();
                w.set_thermal(Some(Thermal { t0: 20.0 - gx * h.0 - gy * h.1, gx, gy, tc }));
                let (mut o, mut late) = (String::new(), vec![]);
                for i in 0..200 {
                    let t = w.head_temperature().unwrap();
                    let _ = writeln!(o, "{steer},{n},{k},{i},{t:.3}");
                    if i >= 100 { late.push(t) }
                    run(&mut w, 1.0);
                }
                (mean(&late.iter().map(|t| (t - tc).abs()).collect::<Vec<_>>()), (mean(&late) - tc).abs(), o)
            }).collect();
            println!("temperature steering {steer}, set-up {n} (Tc {tc}): mean miss {:.2}, {}/8 settle within 1", mean(&r.iter().map(|x| x.0).collect::<Vec<_>>()), r.iter().filter(|x| x.1 < 1.0).count());
            for x in r { s += &x.2 }
        }
    }
    std::fs::write(format!("{out}/heat.csv"), s).unwrap();
}

/// What touching the head, or firing AVA directly, does to AVA and to the worm's direction, over 24 random starts.
fn touch() {
    for (label, touch, fire) in [("untouched", false, false), ("head touch", true, false), ("AVA fired", false, true)] {
        let r: Vec<(f32, f32, f32)> = (1..=24u64).into_par_iter().map(|k| {
            let mut w = start(k, WorldParams::default(), true, true, |_| {});
            run(&mut w, 17.0);
            let i = ["AVAL", "AVAR"].map(|n| w.neuron_index(n).unwrap());
            if touch { w.poke(Site::Head) }
            if fire { for j in i { w.stimulate(j) } }
            let (mut top, mut on, mut p, mut hist) = (f32::MIN, 0.0f32, 0.0f32, vec![0.0f32]);
            let mut last = w.body().center();
            for n in 1..=40_000 {
                w.step(DT);
                let v = 0.5 * (w.v()[i[0]] + w.v()[i[1]]);
                top = top.max(v);
                if v > -40.0 { on += DT * 1e-3 }
                if n % 400 == 0 {
                    let (c, h) = (w.body().center(), w.body().head());
                    let l = (h.0 - c.0).hypot(h.1 - c.1).max(1e-6);
                    p += ((c.0 - last.0) * (h.0 - c.0) + (c.1 - last.1) * (h.1 - c.1)) / l;
                    last = c;
                    hist.push(p);
                }
            }
            (top, on, (30..hist.len()).map(|k| hist[k] - hist[k - 30]).fold(f32::MAX, f32::min))
        }).collect();
        println!("{label}: AVA more than half on in {} of 24 starts (longest {:.2} s), backs up more than 0.1 BL in 3 s in {}", r.iter().filter(|x| x.1 > 0.0).count(), r.iter().map(|x| x.1).fold(0.0, f32::max), r.iter().filter(|x| x.2 < -0.1).count());
        println!("   peak mV {:.0?}\n   seconds on {:.1?}\n   worst 3 s (BL) {:.2?}", r.iter().map(|x| x.0).collect::<Vec<_>>(), r.iter().map(|x| x.1).collect::<Vec<_>>(), r.iter().map(|x| x.2).collect::<Vec<_>>());
    }
}

/// Which way does it go without the scripted head swing, and without the sensing distance? 8 starts, no layer.
fn head() {
    for (label, smooth) in [("smooth", true), ("first version", false)] {
        for (how, off_at, lag) in [("head swing on", f32::MAX, 0.4994992f32), ("off from the start", 0.0, 0.4994992), ("off after 20 s", 20.0, 0.4994992), ("off from the start, sensing distance 0", 0.0, 0.0), ("off from the start, sensing distance 2", 0.0, 2.0)] {
            let r: Vec<(f32, f32)> = (1..=8u64).into_par_iter().map(|k| {
                let mut p = WorldParams::default();
                p.proprio_lag = lag;
                let off = |w: &mut World| { w.shortcuts.head_wave = 0.0; if let Some(g) = w.glide.as_mut() { g.head_wave = 0.0 } };
                let mut w = start(k, p, smooth, false, |w| if off_at == 0.0 { off(w) });
                run(&mut w, 12.0);
                if off_at == 20.0 { off(&mut w) }
                run(&mut w, 30.0);
                (w.metrics().speed_bl_s(), w.metrics().wave_dir())
            }).collect();
            println!("{label}, {how}: speed {:.2?}, wave runs to the tail in {}/8", r.iter().map(|x| x.0).collect::<Vec<_>>(), r.iter().filter(|x| x.1 > 0.0).count());
        }
    }
}

pub fn go(out: &str, which: Option<&str>) {
    std::fs::create_dir_all(out).unwrap();
    let on = |n: &str| which.is_none_or(|w| w == n);
    if on("crawl") { crawl() }
    if on("stuck") { stuck(out) }
    if on("trace") { trace(out) }
    if on("food") { food(out) }
    if on("heat") { heat(out) }
    if on("nohead") { nohead(out) }
    if on("head") { head() }
    if on("touch") { touch() }
}
