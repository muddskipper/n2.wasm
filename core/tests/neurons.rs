use celegan_core::connectome::{Connectome, Csr, N_NEURONS};
use celegan_core::neurons::{Network, Ou, Params};

fn empty_connectome() -> Connectome {
    Connectome {
        names: (0..N_NEURONS).map(|i| format!("N{i}")).collect(),
        chem: Csr { row_ptr: vec![0; N_NEURONS + 1], col: vec![], w: vec![] },
        gap: Csr { row_ptr: vec![0; N_NEURONS + 1], col: vec![], w: vec![] },
        sign: vec![1; N_NEURONS],
        nmj: vec![],
    }
}

#[test]
fn isolated_neuron_step_response() {
    let p = Params::default();
    let mut net = Network::new(&empty_connectome(), p, 1);
    net.noise_enabled(false);
    let mut i_ext = vec![0.0f32; N_NEURONS];
    let current = 2.0; // pA
    i_ext[0] = current;
    let tau = p.c / p.g_leak; // ms
    let amp = current / p.g_leak; // steady-state rise in mV
    let dt = 0.1;
    let steps_tau = (tau / dt).round() as usize;
    for _ in 0..steps_tau {
        net.step(dt, &i_ext);
    }
    let expect = p.e_leak + amp * (1.0 - (-1.0f32).exp());
    assert!((net.v[0] - expect).abs() < 0.02 * amp, "v(tau)={} expected {}", net.v[0], expect);
    for _ in 0..(steps_tau * 20) {
        net.step(dt, &i_ext);
    }
    let steady = p.e_leak + amp;
    assert!((net.v[0] - steady).abs() < 0.01 * amp, "steady {} expected {}", net.v[0], steady);
    assert!((net.v[1] - p.e_leak).abs() < 1e-3, "undriven neuron moved: {}", net.v[1]);
}

#[test]
fn deterministic_for_seed() {
    let c = Connectome::embedded();
    let run = |seed| {
        let mut net = Network::new(&c, Params::default(), seed);
        let mut i_ext = vec![0.0f32; N_NEURONS];
        i_ext[c.index_of("ALML").unwrap()] = 3.0;
        for _ in 0..10_000 {
            net.step(0.1, &i_ext);
        }
        net.v.iter().map(|x| x.to_bits()).collect::<Vec<_>>()
    };
    assert_eq!(run(7), run(7));
    assert_ne!(run(7), run(8), "different seeds should differ when noise is on");
}

#[test]
fn ou_statistics() {
    let (tau, sigma) = (100.0f32, 2.0f32);
    let mut ou = Ou::new(42, tau, sigma);
    let n = 200_000;
    let xs: Vec<f64> = (0..n).map(|_| ou.next(tau / 2.0) as f64).collect();
    let mean = xs.iter().sum::<f64>() / n as f64;
    let var = xs.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / n as f64;
    assert!(mean.abs() < 0.05 * sigma as f64, "mean {mean}");
    assert!((var.sqrt() / sigma as f64 - 1.0).abs() < 0.05, "std {}", var.sqrt());
}

#[test]
fn stable_at_small_dt_and_big_gains() {
    let c = Connectome::embedded();
    for dt in [0.025f32, 0.1] {
        let mut p = Params::default();
        p.gap_scale *= 10.0;
        p.chem_scale *= 10.0;
        let mut net = Network::new(&c, p, 3);
        let mut i_ext = vec![0.0f32; N_NEURONS];
        for k in 0..20 {
            i_ext[k * 7] = if k % 2 == 0 { 8.0 } else { -8.0 };
        }
        for step in 0..50_000 {
            net.step(dt, &i_ext);
            if step % 5_000 == 0 {
                assert!(net.v.iter().all(|v| v.is_finite() && *v > -200.0 && *v < 100.0), "dt {dt} step {step}");
            }
        }
        assert!(net.v.iter().all(|v| v.is_finite() && *v > -200.0 && *v < 100.0), "dt {dt}");
    }
    // everything ablated stays valid too
    let mut net = Network::new(&c, Params::default(), 3);
    for i in 0..N_NEURONS {
        net.set_ablated(i, true);
    }
    let i_ext = vec![5.0f32; N_NEURONS];
    for _ in 0..10_000 {
        net.step(0.1, &i_ext);
    }
    assert!(net.v.iter().all(|v| v.is_finite()));
}

#[test]
fn ablation_clamps() {
    let c = Connectome::embedded();
    let p = Params::default();
    let mut net = Network::new(&c, p, 1);
    net.set_ablated(5, true);
    let mut i_ext = vec![0.0f32; N_NEURONS];
    i_ext[5] = 10.0;
    for _ in 0..1_000 {
        net.step(0.1, &i_ext);
    }
    assert_eq!(net.v[5], p.e_leak);
    assert_eq!(net.s[5], 0.0);
    net.set_ablated(5, false);
    for _ in 0..1_000 {
        net.step(0.1, &i_ext);
    }
    assert!(net.v[5] > p.e_leak + 1.0, "un-ablated neuron should respond to current");
}

#[test]
fn adaptation_terminates_sustained_drive() {
    let run = |g_adapt: f32| {
        let mut p = Params::default();
        p.g_adapt = g_adapt;
        p.tau_adapt = 300.0;
        let mut net = Network::new(&empty_connectome(), p, 1);
        net.noise_enabled(false);
        net.set_adaptive(0, true);
        let mut i_ext = vec![0.0f32; N_NEURONS];
        i_ext[0] = 4.0;
        let (mut peak, mut late) = (f32::MIN, 0.0);
        for step in 0..30_000 {
            net.step(0.1, &i_ext);
            peak = peak.max(net.v[0]);
            if step == 29_999 {
                late = net.v[0];
            }
        }
        (peak, late)
    };
    let (peak0, late0) = run(0.0);
    assert!((peak0 - late0).abs() < 0.1, "without adaptation V must plateau: peak {peak0} late {late0}");
    let (peak, late) = run(0.3);
    assert!(late < peak - 3.0, "adaptation must pull V down from its peak: peak {peak} late {late}");
}

fn two_neuron_chem(w: f32) -> Connectome {
    let mut c = empty_connectome();
    // neuron 1 receives from neuron 0
    let mut row_ptr = vec![0u32; N_NEURONS + 1];
    for r in 2..=N_NEURONS {
        row_ptr[r] = 1;
    }
    c.chem = Csr { row_ptr, col: vec![0], w: vec![w] };
    c
}

#[test]
fn edge_override_flips_sign_and_scales() {
    let drive = |flip: bool, scale: f32| {
        let mut net = Network::new(&two_neuron_chem(1.0), Params::default(), 1);
        net.noise_enabled(false);
        if flip || scale != 1.0 {
            assert!(net.override_edge(0, 1, flip, scale));
        }
        let mut i_ext = vec![0.0f32; N_NEURONS];
        i_ext[0] = 4.0;
        for _ in 0..5_000 {
            net.step(0.1, &i_ext);
        }
        net.v[1] - net.p.e_leak
    };
    let exc = drive(false, 1.0);
    let inh = drive(true, 1.0);
    let exc_half = drive(false, 0.5);
    assert!(exc > 0.5, "excitatory edge should depolarise: {exc}");
    assert!(inh < -0.5, "overridden edge should hyperpolarise: {inh}");
    assert!(exc_half > 0.0 && exc_half < exc, "scaled edge should be weaker: {exc_half} vs {exc}");
    let mut net = Network::new(&two_neuron_chem(1.0), Params::default(), 1);
    assert!(!net.override_edge(5, 1, true, 1.0), "no such edge must report false");
}

#[test]
fn plateau_plus_adaptation_makes_an_intrinsic_oscillator() {
    let run = |g_plat: f32| {
        let mut p = Params::default();
        p.g_plat = g_plat;
        p.g_adapt = 0.2;
        p.tau_adapt = 800.0;
        let mut net = Network::new(&empty_connectome(), p, 1);
        net.noise_enabled(false);
        net.set_adaptive(0, true);
        let mut i_ext = vec![0.0f32; N_NEURONS];
        i_ext[0] = 0.5;
        let (mut prev, mut crossings, mut last, mut first) = (net.v[0], 0, 0.0f32, 0.0f32);
        for step in 0..150_000 {
            net.step(0.1, &i_ext);
            let t = step as f32 * 0.1;
            if t > 3000.0 && prev < -40.0 && net.v[0] >= -40.0 {
                if crossings == 0 {
                    first = t;
                }
                last = t;
                crossings += 1;
            }
            prev = net.v[0];
        }
        let period = if crossings > 1 { (last - first) / (crossings - 1) as f32 / 1000.0 } else { 0.0 };
        (crossings, period)
    };
    let (n0, _) = run(0.0);
    assert_eq!(n0, 0, "without the plateau current there must be no oscillation");
    let (n, period) = run(0.2);
    assert!(n >= 4, "expected a sustained oscillation, got {n} cycles");
    assert!((0.8..=2.5).contains(&period), "period {period} s");
}

/// An ablated cell must not hold its gap-junction partners down: they behave as if it were not there.
#[test]
fn ablated_neuron_does_not_drain_its_gap_partners() {
    let c = Connectome::embedded();
    let ava = [c.index_of("AVAL").unwrap(), c.index_of("AVAR").unwrap()];
    let mut p = Params::default();
    p.chem_scale = 0.0; // gap junctions only
    let mut net = Network::new(&c, p, 1);
    net.noise_enabled(false);
    ava.iter().for_each(|&i| net.set_ablated(i, true));
    let target = (0..N_NEURONS)
        .filter(|&i| !ava.contains(&i) && c.gap.row(i).any(|k| ava.contains(&(c.gap.col[k] as usize))))
        .find(|&i| c.names[i].starts_with("DA"))
        .expect("AVA is gap-coupled to a DA neuron");
    // depolarise everything except AVA by the same current: with no drain, all sit at E_leak + I / g_leak
    let mut i_ext = vec![1.0f32; N_NEURONS];
    ava.iter().for_each(|&i| i_ext[i] = 0.0);
    for _ in 0..20_000 {
        net.step(0.1, &i_ext);
    }
    let want = p.e_leak + 1.0 / p.g_leak;
    assert!((net.v[target] - want).abs() < 0.05, "{} at {} mV, expected {want}", c.names[target], net.v[target]);
    // releasing the ablation restores the wiring
    ava.iter().for_each(|&i| net.set_ablated(i, false));
    for _ in 0..20_000 {
        net.step(0.1, &i_ext);
    }
    assert!(net.v[target] < want - 0.05, "gap junctions should be back");
}

/// AVA's plateau outlasts a short input, and its adaptation ends it: on, still on after 1 s, off by 8 s.
#[test]
fn ava_plateau_outlasts_its_input_then_ends() {
    use celegan_core::world::{World, WorldParams};
    let mut p = WorldParams::default();
    // every gain is pinned, so refitting the worm cannot change what this tests
    for (k, v) in [("muscle_gain", 1.6032369), ("muscle_tau_ms", 180.83209), ("proprio_gain", 1.4873422), ("proprio_lag", 0.4994992), ("bias_avb", 0.5289513), ("touch_current", 23.566141), ("chemo_gain", 4.8583193), ("cmd_mutual", 7.684557), ("gap_scale", 0.003), ("chem_scale", 0.003), ("noise_sigma", 0.0), ("g_adapt", 1.151906), ("tau_adapt", 3027.4336), ("g_plat", 0.75526553), ("homeo", 1.0), ("chem_inter", 1.0), ("touch_gap", 1.0), ("cmd_out", 1.0), ("cmd_plat", 3.0), ("cmd_adapt", 1.5), ("cmd_tau", 3000.0), ("cmd_offset", 6.0)] {
        assert!(p.set(k, v), "{k}");
    }
    let mut w = World::with_params(1, p);
    let ava = ["AVAL", "AVAR"].map(|n| w.neuron_index(n).unwrap());
    let on = |w: &World| ava.iter().all(|&i| w.v()[i] > w.vh()[i]);
    let run = |w: &mut World, s: f32| (0..(s * 4000.0) as usize).for_each(|_| w.step(0.25));
    run(&mut w, 5.0);
    assert!(!on(&w), "quiet before the input");
    ava.iter().for_each(|&i| w.stimulate(i));
    run(&mut w, 1.4); // 0.4 s pulse + 1 s
    assert!(on(&w), "still on 1 s after the pulse");
    run(&mut w, 8.0);
    assert!(!on(&w), "off again by itself");
}
