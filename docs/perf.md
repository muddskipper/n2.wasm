# Performance (dt = 0.1 ms, 302 neurons, one thread, same machine, noisy +/-10%)

The first table is from 2026-12-06, before later additions to the neuron model. On 2026-12-25 the shipped build did 129k (scalar), 134k (SIMD) and 142k (SIMD + fast math) steps/s in Node, one run each, and 200k native.

Real time is 10,000 steps/s, so max timescale = steps/s / 10,000.

| Target | Steps/s | Max timescale |
|---|---|---|
| Native, exact exp, original CSR kernel | 235k | 23.5x |
| Native, restructured kernel (split exc/inh CSR, 4 accumulators, precomputed gap sums) | 240-280k | 24-28x |
| Native, fast exp/sigmoid | no measurable gain | |
| wasm scalar (Node, wasm-opt) | 161k | 16.1x |
| wasm SIMD (Node, wasm-opt) | 172k | 17.2x |
| wasm SIMD + fast math (Node) | 205k | 20.5x |
| Chrome headless, SIMD build, in the worker | 153k | 15.3x |
| Chrome headless, scalar build | 150k | 15.0x |

Variants tried: dense matvec for the chemical product was 5.1x slower than CSR (1.22 us vs 6.24 us per step). A skip-silent-presynaptic mask was rejected: the resting gate is 0.034 and only 2 of 302 gates are below 0.05, so there is nothing to skip. Fast exp/sigmoid helps the SIMD wasm build by about 15-20% (about 6% on 2026-12-25). It changes individual trajectories but not the gait (`core/tests/fastmath_speed.rs`), so it is on by default (`set_fast_math` export). SIMD build: 297 `f32x4` instructions; scalar: 0. wasm-opt -O3: 182 KB scalar, 185 KB SIMD then; 235 KB and 238 KB on 2026-12-25 with the behaviour layer (about 97 KB each gzipped).

The step is dominated by sparse gathers (about 5,800 multiply-adds per step) and the per-neuron divide and exp, which WebAssembly cannot vectorise across a gather. Reproduce with `cargo run -p bench --release -- steps` and `node tools/wasm_bench.mjs 3 --dist`.

## Step size (bench dtstudy, 6 seeds, native, 1 thread)

The neuron update is exponential Euler (stable at any step), so the integration step can grow. Gait after a 25 s settle, for the 2026-12-06 worm (`docs/how-it-works.md` Section 11 has the current one):

| dt | Hz | speed BL/s | wavelength BL | max timescale |
|---|---|---|---|---|
| 0.10 ms | 0.465 | 0.370 | 1.78 | 21.7x |
| 0.25 ms | 0.464 | 0.368 | 1.78 | 52x |
| 0.50 ms | 0.461 | 0.358 | 1.77 | 91x |
| 1.00 ms | 0.456 | 0.347 | 1.77 | 153x |

The browser therefore defaults to 0.25 ms (about 1% change) and uses 0.5 ms above 10x (about 3%). `core/tests/step_size.rs` guards it.
