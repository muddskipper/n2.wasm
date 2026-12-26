use celegan_core::connectome::{Connectome, N_NEURONS};

#[test]
fn loads_302_neurons() {
    let c = Connectome::embedded();
    assert_eq!(c.names.len(), N_NEURONS);
    assert_eq!(N_NEURONS, 302);
    for n in ["AVAL", "DA1", "VB2"] {
        assert!(c.index_of(n).is_some(), "missing neuron {n}");
    }
}

#[test]
fn gap_junctions_symmetric() {
    let c = Connectome::embedded();
    let g = &c.gap;
    assert!(g.col.len() > 500, "suspiciously few gap junctions: {}", g.col.len());
    for i in 0..N_NEURONS {
        for k in g.row_ptr[i] as usize..g.row_ptr[i + 1] as usize {
            let j = g.col[k] as usize;
            let w = g.w[k];
            let back = (g.row_ptr[j] as usize..g.row_ptr[j + 1] as usize)
                .find(|&m| g.col[m] as usize == i)
                .unwrap_or_else(|| panic!("gap {i}->{j} has no reverse"));
            assert!((g.w[back] - w).abs() < 1e-6, "gap {i}<->{j} asymmetric");
        }
    }
}

#[test]
fn motor_classes_reach_muscle() {
    let c = Connectome::embedded();
    for class in ["DA", "DB", "VA", "VB", "DD", "VD", "AS"] {
        let has = c.nmj.iter().any(|e| {
            let name = &c.names[e.neuron as usize];
            name.starts_with(class) && name[class.len()..].chars().all(|ch| ch.is_ascii_digit())
        });
        assert!(has, "class {class} has no NMJ edge");
    }
    for e in &c.nmj {
        assert!((e.muscle as usize) < 48, "muscle index out of range");
        assert!(e.w > 0.0);
    }
}

#[test]
fn signs_valid() {
    let c = Connectome::embedded();
    assert_eq!(c.sign.len(), N_NEURONS);
    assert!(c.sign.iter().all(|&s| s == -1 || s == 1));
    assert_eq!(c.sign[c.index_of("DD1").unwrap()], -1);
    assert_eq!(c.sign[c.index_of("VD1").unwrap()], -1);
    assert_eq!(c.sign[c.index_of("DA1").unwrap()], 1);
}
