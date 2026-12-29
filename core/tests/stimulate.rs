use celegan_core::world::World;

const DT: f32 = 0.1;

/// No background noise, so nothing fires by itself and only the stimulus can.
fn quiet_world() -> World {
    let mut p = celegan_core::world::WorldParams::default();
    assert!(p.set("noise_sigma", 0.0));
    World::with_params(1, p)
}

fn peak_after(stim: Option<&str>, watch: &str) -> f32 {
    let mut w = quiet_world();
    for _ in 0..(20_000.0 / DT) as usize {
        w.step(DT);
    }
    if let Some(n) = stim {
        let i = w.neuron_index(n).unwrap();
        w.stimulate(i);
    }
    let k = w.neuron_index(watch).unwrap();
    let mut peak = f32::MIN;
    for _ in 0..(600.0 / DT) as usize {
        w.step(DT);
        peak = peak.max(w.v()[k]);
    }
    peak
}

/// Firing a neuron from the viewer must visibly depolarize it, and only for a short pulse.
#[test]
fn stimulating_a_neuron_fires_it() {
    for n in ["AVAL", "DB3", "ASEL"] {
        let quiet = peak_after(None, n);
        let fired = peak_after(Some(n), n);
        assert!(fired > quiet + 8.0, "{n}: peak {fired} mV fired vs {quiet} mV quiet");
    }
}

#[test]
fn stimulation_only_lasts_one_pulse() {
    // AVA's own plateau is meant to outlast a pulse, so switch it off: this is about the injected current
    let mut p = celegan_core::world::WorldParams::default();
    assert!(p.set("cmd_plat", 0.0) && p.set("cmd_adapt", 0.0));
    let mut w = World::with_params(1, p);
    let i = w.neuron_index("AVAL").unwrap();
    w.stimulate(i);
    for _ in 0..(1_000.0 / DT) as usize {
        w.step(DT);
    }
    let after = w.v()[i];
    for _ in 0..(1_000.0 / DT) as usize {
        w.step(DT);
    }
    // no sustained drive: the neuron is not still pinned far above where it settles
    assert!((w.v()[i] - after).abs() < 25.0);
}
