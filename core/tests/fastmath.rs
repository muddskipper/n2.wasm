use celegan_core::fastmath::{fast_exp, fast_sigmoid};

#[test]
fn fast_sigmoid_is_accurate_over_the_useful_range() {
    let mut worst = 0.0f32;
    let mut x = -20.0f32;
    while x <= 20.0 {
        let exact = 1.0 / (1.0 + (-x).exp());
        worst = worst.max((fast_sigmoid(x) - exact).abs());
        x += 0.0137;
    }
    assert!(worst < 1e-6, "max abs error {worst}");
}

#[test]
fn fast_exp_is_accurate_over_the_useful_range() {
    let mut worst = 0.0f32;
    let mut x = -20.0f32;
    while x <= 5.0 {
        let exact = x.exp();
        worst = worst.max(((fast_exp(x) - exact) / exact).abs());
        x += 0.0071;
    }
    assert!(worst < 2e-6, "max relative error {worst}");
}

#[test]
fn fast_math_is_finite_and_bounded_at_extremes() {
    for x in [1e4f32, -1e4, 100.0, -100.0, f32::MAX, f32::MIN] {
        assert!(fast_exp(x).is_finite() && fast_exp(x) >= 0.0, "exp({x})");
        let s = fast_sigmoid(x);
        assert!((0.0..=1.0).contains(&s), "sigmoid({x}) = {s}");
    }
    assert!(fast_sigmoid(f32::NAN).is_nan() || fast_sigmoid(f32::NAN).is_finite());
    assert!(fast_exp(-1.0) > 0.0 && fast_exp(-30.0) >= 0.0);
}

#[test]
fn fast_sigmoid_is_monotonic() {
    let mut prev = -1.0f32;
    let mut x = -15.0f32;
    while x <= 15.0 {
        let s = fast_sigmoid(x);
        assert!(s >= prev - 1e-6, "not monotonic at {x}: {s} < {prev}");
        prev = s;
        x += 0.01;
    }
}
