//! Cheap exp and sigmoid for the inner loop. Accuracy: `fast_exp` relative error below 1e-6 on
//! [-20, 5], `fast_sigmoid` absolute error below 1e-6. Branch-free so LLVM can vectorise them.

/// e^x via range reduction to |f| <= 0.5 (so the polynomial is evaluated where it is most accurate and
/// the result is continuous across ranges), a degree-6 Taylor polynomial for 2^f, then an exponent
/// bit-shift. Relative error is about 1e-7 everywhere. That matters near x = 0: the neuron kernel
/// computes leaks and synaptic rates as `1 - exp(-small)`, which amplifies any error in exp(small),
/// and an earlier degree-4 version (4e-4 off at its range edges) made the gait jitter at ~7 Hz.
/// Inputs are clamped to a range that keeps the result a finite, non-negative f32.
#[inline(always)]
pub fn fast_exp(x: f32) -> f32 {
    let t = x.clamp(-80.0, 80.0) * std::f32::consts::LOG2_E;
    let n = (t + 0.5).floor();
    let f = (t - n) * std::f32::consts::LN_2; // in [-0.347, 0.347]: e^f by Taylor series
    let p = 1.0 + f * (1.0 + f * (0.5 + f * (1.0 / 6.0 + f * (1.0 / 24.0 + f * (1.0 / 120.0 + f * (1.0 / 720.0))))));
    let bits = ((n as i32 + 127) as u32) << 23;
    p * f32::from_bits(bits)
}

/// Logistic function 1 / (1 + e^-x).
#[inline(always)]
pub fn fast_sigmoid(x: f32) -> f32 {
    1.0 / (1.0 + fast_exp(-x))
}
