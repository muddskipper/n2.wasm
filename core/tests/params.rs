use celegan_core::world::{WorldParams, PARAM_KEYS};

#[test]
fn every_param_key_roundtrips() {
    let mut p = WorldParams::default();
    for (i, key) in PARAM_KEYS.iter().enumerate() {
        let v = 0.123 + i as f32;
        assert!(p.set(key, v), "unknown key {key}");
        assert_eq!(p.get(key), Some(v), "get after set for {key}");
    }
    assert!(!p.set("nonsense", 1.0));
    assert_eq!(p.get("nonsense"), None);
}

#[test]
fn flat_json_roundtrips() {
    let mut p = WorldParams::default();
    for (i, key) in PARAM_KEYS.iter().enumerate() {
        p.set(key, 0.5 + i as f32 * 0.25);
    }
    let q = WorldParams::from_flat(&p.to_flat());
    for key in PARAM_KEYS {
        assert_eq!(p.get(key), q.get(key), "{key}");
    }
}

#[test]
fn param_keys_are_unique_and_match_documented_ids() {
    let mut k = PARAM_KEYS.to_vec();
    k.sort();
    k.dedup();
    assert_eq!(k.len(), PARAM_KEYS.len());
    // ids 0..5 are fixed by the wasm export contract
    assert_eq!(&PARAM_KEYS[..6], &["muscle_gain", "proprio_gain", "noise_sigma", "gap_scale", "chem_scale", "muscle_tau_ms"]);
}
