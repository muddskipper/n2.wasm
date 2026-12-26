//! Conductance-based graded-potential network (Wicks/Kunert style).
//!
//! C dV_i/dt = -gL (V_i - EL) - sum_j g_gap,ij (V_i - V_j)
//!             - sum_j w_ij s_j (V_i - E_j) + I_ext,i
//!
//! Units: mV, ms, pF (C), nS (conductances), pA (currents).
//!
//! Integration: per neuron, with the conductances and neighbour voltages frozen
//! at the start of the step, the membrane equation is linear in V_i and is
//! solved exactly (exponential Euler). The update is a relaxation toward a
//! convex combination of reversal potentials/neighbour voltages plus I/g, so it
//! is stable for any dt and any gain. `s_j` is a first-order synaptic gate
//! driven by a sigmoid of the presynaptic voltage, also exponential Euler.

use crate::fastmath::{fast_exp, fast_sigmoid};
use crate::connectome::{Connectome, Csr, N_NEURONS};

/// Bounds on every membrane voltage (mV): about the potassium and the calcium reversal potentials.
const V_MIN: f32 = -90.0;
const V_MAX: f32 = 50.0;

#[derive(Clone, Copy, Debug)]
pub struct Params {
    pub c: f32,
    pub g_leak: f32,
    pub e_leak: f32,
    pub gap_scale: f32,
    pub chem_scale: f32,
    pub e_exc: f32,
    pub e_inh: f32,
    pub v_half: f32,
    pub v_width: f32,
    pub tau_syn: f32,
    pub noise_sigma: f32,
    pub noise_tau_ms: f32,
    /// Slow adaptation (Ca-activated K-like) conductance for neurons marked adaptive; 0 = off.
    pub g_adapt: f32,
    pub tau_adapt: f32,
    /// Regenerative plateau (persistent-inward-like) conductance for adaptive neurons; with
    /// adaptation it makes a relaxation oscillator. 0 = off.
    pub g_plat: f32,
    /// > 0.5: every neuron's half-activation sits at its own resting equilibrium in the intact network
    /// (a homeostatic assumption, not data), so no neuron starts pinned on or off. 0 = global `v_half`.
    pub homeo: f32,
    /// With `homeo`: how far (mV) the oscillator motor neurons rest below half-activation, so they stay
    /// quiet until their command interneurons depolarise them.
    pub motor_offset: f32,
    /// Same two currents for the reversal command cell AVA: a plateau (nS) that outlasts its input and an
    /// adaptation (nS, ms) that ends it, plus how far (mV) it rests below half-activation. 0 = off.
    pub cmd_plat: f32,
    pub cmd_adapt: f32,
    pub cmd_tau: f32,
    pub cmd_offset: f32,
}

impl Default for Params {
    /// Documented starting values; `bench tune` refines the global gains.
    fn default() -> Params {
        Params {
            c: 1.5,           // pF
            g_leak: 0.1,      // nS  (tau = 15 ms)
            e_leak: -60.0,    // mV
            gap_scale: 0.05,  // nS per unit weight
            chem_scale: 0.1,  // nS per unit weight
            e_exc: 0.0,       // mV
            e_inh: -80.0,     // mV
            v_half: -40.0,    // mV
            v_width: 6.0,     // mV
            tau_syn: 10.0,    // ms
            noise_sigma: 2.0, // pA
            noise_tau_ms: 100.0,
            g_adapt: 0.0,     // nS, off unless a world enables it
            tau_adapt: 400.0, // ms
            g_plat: 0.0,      // nS, off unless a world enables it
            homeo: 0.0,
            motor_offset: 0.0, // mV
            cmd_plat: 0.0,
            cmd_adapt: 0.0,
            cmd_tau: 2000.0,
            cmd_offset: 0.0,
        }
    }
}

/// Small deterministic generator (SplitMix64) with Box-Muller normals.
#[derive(Clone, Debug)]
pub struct Rng {
    state: u64,
    spare: Option<f32>,
}

impl Rng {
    pub fn new(seed: u64) -> Rng {
        Rng { state: seed, spare: None }
    }
    pub fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// Uniform in (0, 1].
    pub fn uniform(&mut self) -> f32 {
        ((self.next_u64() >> 40) as f32 + 1.0) / 16_777_216.0
    }
    pub fn normal(&mut self) -> f32 {
        if let Some(s) = self.spare.take() {
            return s;
        }
        let (u1, u2) = (self.uniform(), self.uniform());
        let r = (-2.0 * u1.ln()).sqrt();
        let th = std::f32::consts::TAU * u2;
        self.spare = Some(r * th.sin());
        r * th.cos()
    }
}

/// Ornstein-Uhlenbeck process (smooth correlated noise), exact discretisation.
#[derive(Clone, Debug)]
pub struct Ou {
    x: f32,
    tau_ms: f32,
    sigma: f32,
    rng: Rng,
}

impl Ou {
    pub fn new(seed: u64, tau_ms: f32, sigma: f32) -> Ou {
        let mut rng = Rng::new(seed);
        let x = sigma * rng.normal();
        Ou { x, tau_ms, sigma, rng }
    }
    pub fn set(&mut self, tau_ms: f32, sigma: f32) {
        self.tau_ms = tau_ms;
        self.sigma = sigma;
    }
    pub fn next(&mut self, dt_ms: f32) -> f32 {
        let a = (-dt_ms / self.tau_ms).exp();
        self.x = self.x * a + self.sigma * (1.0 - a * a).sqrt() * self.rng.normal();
        self.x
    }
}

/// Neurons that receive the noise drive: command interneurons and AWC baseline.
const NOISE_TARGETS: [&str; 8] = ["AVBL", "AVBR", "AVAL", "AVAR", "RIML", "RIMR", "AWCL", "AWCR"];

#[derive(Clone)]
pub struct Network {
    pub v: Vec<f32>,
    pub s: Vec<f32>,
    pub p: Params,
    chem: Csr,
    chem_w0: Vec<f32>,
    edge_flip: Vec<bool>,
    adapt: Vec<f32>,
    adaptive: Vec<bool>,
    /// Which adaptive neurons use the `cmd_*` currents instead of the motor-neuron ones.
    command: Vec<bool>,
    /// Half-activation voltage and resting activation of each neuron.
    vh: Vec<f32>,
    rest: Vec<f32>,
    /// The operating point must be recomputed before the next step; `fresh` = no step taken yet.
    dirty: bool,
    fresh: bool,
    gap: Csr,
    gap_w0: Vec<f32>,
    /// Gap weights in use: the wiring, minus every junction of an ablated neuron.
    gap_w: Vec<f32>,
    gap_rowsum: Vec<f32>,
    split: [SplitCsr; 2], // [excitatory, inhibitory] chemical edges, rebuilt when weights/signs change
    sign: Vec<i8>,
    ablated: Vec<bool>,
    v_next: Vec<f32>,
    i_tot: Vec<f32>,
    noise_idx: Vec<usize>,
    ou: Vec<Ou>,
    noise_on: bool,
    fast_math: bool,
    /// Speed of the motor neurons' slow adaptation, which sets the crawl's rhythm (1 = as fitted).
    pub gait_pace: f32,
    act: Vec<f32>,
    g_tot: Vec<f32>,
    num_tot: Vec<f32>,
}

/// One class of presynaptic edges (all excitatory or all inhibitory) in CSR form.
#[derive(Clone, Default)]
struct SplitCsr {
    row_ptr: Vec<u32>,
    col: Vec<u32>,
    w: Vec<f32>,
}

impl SplitCsr {
    #[inline(always)]
    fn row(&self, i: usize) -> (&[u32], &[f32]) {
        let (a, b) = (self.row_ptr[i] as usize, self.row_ptr[i + 1] as usize);
        (&self.col[a..b], &self.w[a..b])
    }
}

/// sum_k w[k] * x[cols[k]] with four independent accumulators, so the adds are not one long
/// dependency chain and the gathers can overlap.
#[inline(always)]
fn dot_gather(cols: &[u32], w: &[f32], x: &[f32]) -> f32 {
    let cc = cols.chunks_exact(4);
    let wc = w.chunks_exact(4);
    let (cr, wr) = (cc.remainder(), wc.remainder());
    let mut acc = [0.0f32; 4];
    for (c4, w4) in cc.zip(wc) {
        for l in 0..4 {
            acc[l] += w4[l] * x[c4[l] as usize];
        }
    }
    let mut t = (acc[0] + acc[1]) + (acc[2] + acc[3]);
    for (c, wv) in cr.iter().zip(wr) {
        t += wv * x[*c as usize];
    }
    t
}

#[inline]
fn sigmoid(x: f32) -> f32 {
    1.0 / (1.0 + (-x).exp())
}

impl Network {
    pub fn new(c: &Connectome, p: Params, seed: u64) -> Network {
        let noise_idx: Vec<usize> = NOISE_TARGETS.iter().filter_map(|n| c.index_of(n)).collect();
        let mut seeder = Rng::new(seed);
        let ou = noise_idx.iter().map(|_| Ou::new(seeder.next_u64(), p.noise_tau_ms, p.noise_sigma)).collect();
        let rest_act = sigmoid((p.e_leak - p.v_half) / p.v_width);
        let mut net = Network {
            v: vec![p.e_leak; N_NEURONS],
            s: vec![rest_act; N_NEURONS],
            p,
            chem: c.chem.clone(),
            chem_w0: c.chem.w.clone(),
            edge_flip: vec![false; c.chem.col.len()],
            adapt: vec![0.0; N_NEURONS],
            adaptive: vec![false; N_NEURONS],
            command: vec![false; N_NEURONS],
            vh: vec![p.v_half; N_NEURONS],
            rest: vec![rest_act; N_NEURONS],
            dirty: true,
            fresh: true,
            gap: c.gap.clone(),
            gap_w0: c.gap.w.clone(),
            gap_w: c.gap.w.clone(),
            gap_rowsum: (0..N_NEURONS).map(|i| c.gap.row(i).map(|k| c.gap.w[k]).sum()).collect(),
            split: [SplitCsr::default(), SplitCsr::default()],
            sign: c.sign.clone(),
            ablated: vec![false; N_NEURONS],
            v_next: vec![0.0; N_NEURONS],
            i_tot: vec![0.0; N_NEURONS],
            noise_idx,
            ou,
            noise_on: true,
            fast_math: true,
            gait_pace: 1.0,
            act: vec![rest_act; N_NEURONS],
            g_tot: vec![0.0; N_NEURONS],
            num_tot: vec![0.0; N_NEURONS],
        };
        net.rebuild_reversals();
        net
    }

    /// Re-split the chemical synapses into excitatory/inhibitory CSR blocks. Called whenever an
    /// edge weight or sign changes (not per step).
    fn rebuild_reversals(&mut self) {
        let mut out = [SplitCsr::default(), SplitCsr::default()];
        for o in &mut out {
            o.row_ptr.push(0);
        }
        for i in 0..N_NEURONS {
            for k in self.chem.row(i) {
                let j = self.chem.col[k];
                let inh = self.edge_flip[k] || self.sign[j as usize] <= 0;
                let o = &mut out[inh as usize];
                o.col.push(j);
                o.w.push(self.chem.w[k]);
            }
            for o in &mut out {
                let n = o.col.len() as u32;
                o.row_ptr.push(n);
            }
        }
        self.split = out;
        self.dirty = true;
    }

    /// Half-activation voltage of each neuron (mV).
    pub fn vh(&self) -> &[f32] {
        &self.vh
    }
    /// Activation of each neuron at rest (0..1).
    pub fn rest(&self) -> &[f32] {
        &self.rest
    }

    /// Set every neuron's half-activation. With `homeo`, solve the resting state of the intact network
    /// with all gates at their resting activation (linear, diagonally dominant: Gauss-Seidel).
    fn update_operating_point(&mut self) {
        self.dirty = false;
        let p = self.p;
        if p.homeo <= 0.5 {
            self.vh.fill(p.v_half);
            self.rest.fill(sigmoid((p.e_leak - p.v_half) / p.v_width));
            return;
        }
        let off: Vec<f32> = (0..N_NEURONS).map(|i| if !self.adaptive[i] { 0.0 } else if self.command[i] { p.cmd_offset } else { p.motor_offset }).collect();
        for j in 0..N_NEURONS {
            self.rest[j] = sigmoid(-off[j] / p.v_width);
        }
        let mut fixed = vec![(0.0f32, 0.0f32); N_NEURONS]; // conductance, conductance * reversal
        for i in 0..N_NEURONS {
            let (ec, ew) = self.split[0].row(i);
            let (ic, iw) = self.split[1].row(i);
            let (se, si) = (dot_gather(ec, ew, &self.rest), dot_gather(ic, iw, &self.rest));
            // the command plateau is measured from rest (see `step_impl`), so it adds nothing here
            let gp = if self.adaptive[i] && !self.command[i] { p.g_plat * self.rest[i] } else { 0.0 };
            let gap: f32 = self.gap.row(i).map(|k| self.gap.w[k]).sum();
            fixed[i] = (
                p.g_leak + p.chem_scale * (se + si) + gp + p.gap_scale * gap,
                p.g_leak * p.e_leak + p.chem_scale * (se * p.e_exc + si * p.e_inh) + gp * p.e_exc,
            );
        }
        let mut v = vec![p.e_leak; N_NEURONS];
        for _ in 0..500 {
            let mut change = 0.0f32;
            for i in 0..N_NEURONS {
                let r = self.gap.row(i);
                let gn = dot_gather(&self.gap.col[r.clone()], &self.gap.w[r], &v);
                let x = (fixed[i].1 + p.gap_scale * gn) / fixed[i].0;
                change = change.max((x - v[i]).abs());
                v[i] = x;
            }
            if change < 1e-4 {
                break;
            }
        }
        for i in 0..N_NEURONS {
            self.vh[i] = v[i] + off[i];
            if self.fresh && !self.ablated[i] {
                self.v[i] = v[i];
                self.s[i] = self.rest[i];
            }
        }
    }

    pub fn set_params(&mut self, p: Params) {
        self.p = p;
        self.rebuild_reversals();
        for o in &mut self.ou {
            o.set(p.noise_tau_ms, p.noise_sigma);
        }
    }

    pub fn set_ablated(&mut self, i: usize, on: bool) {
        self.ablated[i] = on;
        if on {
            self.v[i] = self.p.e_leak;
            self.s[i] = 0.0;
        }
        self.refresh_gaps();
    }

    /// Scale the gap junction between two neurons relative to its wired weight (both directions).
    pub fn scale_gap(&mut self, a: usize, b: usize, scale: f32) {
        for (r, c) in [(a, b), (b, a)] {
            for k in self.gap.row(r) {
                if self.gap.col[k] as usize == c {
                    self.gap.w[k] = self.gap_w0[k] * scale;
                }
            }
        }
        self.dirty = true;
        self.refresh_gaps();
    }

    fn refresh_gaps(&mut self) {
        // A removed cell takes its gap junctions with it; clamped at rest it would drain its neighbours.
        for r in 0..N_NEURONS {
            let mut sum = 0.0;
            for k in self.gap.row(r) {
                let dead = self.ablated[r] || self.ablated[self.gap.col[k] as usize];
                self.gap_w[k] = if dead { 0.0 } else { self.gap.w[k] };
                sum += self.gap_w[k];
            }
            self.gap_rowsum[r] = sum;
        }
    }

    /// Mark a neuron as subject to the slow adaptation current (`Params::g_adapt`).
    pub fn set_adaptive(&mut self, i: usize, on: bool) {
        self.adaptive[i] = on;
        self.adapt[i] = 0.0;
        self.dirty = true;
    }

    /// Give a neuron the command-cell plateau and adaptation (`Params::cmd_plat`, `cmd_adapt`, `cmd_tau`).
    pub fn set_command(&mut self, i: usize) {
        self.command[i] = true;
        self.set_adaptive(i, true);
        self.adapt[i] = 1.0; // starts adapted, so a fresh worm does not open with a reversal
    }

    /// Override one chemical synapse: `inhibitory = true` forces an inhibitory
    /// reversal (false restores the presynaptic neuron's sign) and the weight
    /// becomes `scale` times its original value. Returns false if there is no
    /// such edge.
    pub fn override_edge(&mut self, pre: usize, post: usize, inhibitory: bool, scale: f32) -> bool {
        for k in self.chem.row(post) {
            if self.chem.col[k] as usize == pre {
                self.edge_flip[k] = inhibitory;
                self.chem.w[k] = self.chem_w0[k] * scale;
                self.rebuild_reversals();
                return true;
            }
        }
        false
    }

    /// Scale every chemical synapse onto the given neurons relative to its wired weight.
    pub fn scale_chem_onto(&mut self, posts: &[usize], scale: f32) {
        for &i in posts {
            for k in self.chem.row(i) {
                self.chem.w[k] = self.chem_w0[k] * scale;
            }
        }
        self.rebuild_reversals();
    }

    pub fn noise_enabled(&mut self, on: bool) {
        self.noise_on = on;
    }

    /// Use the polynomial exp/sigmoid (default, accurate to ~1e-7) or libm's exact ones (reference / measurement).
    pub fn set_fast_math(&mut self, on: bool) {
        self.fast_math = on;
    }

    /// Advance all neurons by `dt_ms`. `i_ext` holds one injected current (pA) per neuron.
    pub fn step(&mut self, dt_ms: f32, i_ext: &[f32]) {
        if self.dirty {
            self.update_operating_point();
        }
        self.fresh = false;
        if self.fast_math {
            self.step_impl::<true>(dt_ms, i_ext)
        } else {
            self.step_impl::<false>(dt_ms, i_ext)
        }
    }

    #[inline(always)]
    fn sig<const FAST: bool>(x: f32) -> f32 {
        if FAST {
            fast_sigmoid(x)
        } else {
            sigmoid(x)
        }
    }

    #[inline(always)]
    fn exp<const FAST: bool>(x: f32) -> f32 {
        if FAST {
            fast_exp(x)
        } else {
            x.exp()
        }
    }

    fn step_impl<const FAST: bool>(&mut self, dt_ms: f32, i_ext: &[f32]) {
        debug_assert_eq!(i_ext.len(), N_NEURONS);
        let p = self.p;
        self.i_tot.copy_from_slice(i_ext);
        if self.noise_on {
            for (k, &i) in self.noise_idx.iter().enumerate() {
                self.i_tot[i] += self.ou[k].next(dt_ms);
            }
        }
        let inv_c = dt_ms / p.c;
        let inv_w = 1.0 / p.v_width;

        // Pass A (vectorisable): gate activation of every neuron from its current voltage.
        for ((a, &v), &vh) in self.act.iter_mut().zip(&self.v).zip(&self.vh) {
            *a = Self::sig::<FAST>((v - vh) * inv_w);
        }

        // Pass B (sparse gathers): total conductance and conductance-weighted reversal sum.
        for i in 0..N_NEURONS {
            let mut g = p.g_leak;
            let mut num = p.g_leak * p.e_leak + self.i_tot[i];
            if self.adaptive[i] {
                let (g_adapt, g_plat) = if self.command[i] { (p.cmd_adapt, p.cmd_plat) } else { (p.g_adapt, p.g_plat) };
                let ga = g_adapt * self.adapt[i];
                g += ga;
                num += ga * p.e_inh;
                // a command cell's plateau opens only above its resting activation (at most half), so it cannot shift its own rest
                let r0 = self.rest[i].min(0.5);
                let gp = g_plat * if self.command[i] { ((self.act[i] - r0) / (1.0 - r0)).max(0.0) } else { self.act[i] };
                g += gp;
                num += gp * p.e_exc;
            }
            let gr = self.gap.row(i);
            let gn = dot_gather(&self.gap.col[gr.clone()], &self.gap_w[gr], &self.v);
            g += p.gap_scale * self.gap_rowsum[i];
            num += p.gap_scale * gn;
            let (ec, ew) = self.split[0].row(i);
            let (ic, iw) = self.split[1].row(i);
            let se = dot_gather(ec, ew, &self.s);
            let si = dot_gather(ic, iw, &self.s);
            g += p.chem_scale * (se + si);
            num += p.chem_scale * (se * p.e_exc + si * p.e_inh);
            self.g_tot[i] = g;
            self.num_tot[i] = num;
        }

        // Pass C (vectorisable): exponential-Euler membrane update; ablated neurons are clamped.
        for i in 0..N_NEURONS {
            let g = self.g_tot[i];
            let v_inf = self.num_tot[i] / g;
            let decay = Self::exp::<FAST>(-g * inv_c);
            // injected currents have no reversal potential of their own, so bound the voltage where ions would
            let vn = (v_inf + (self.v[i] - v_inf) * decay).clamp(V_MIN, V_MAX);
            self.v_next[i] = if self.ablated[i] { p.e_leak } else { vn };
        }

        // Pass D: synaptic gates and the slow adaptation variable.
        let a_s = 1.0 - Self::exp::<FAST>(-dt_ms / p.tau_syn);
        let a_adapt = 1.0 - Self::exp::<FAST>(-dt_ms * self.gait_pace / p.tau_adapt);
        let a_cmd = 1.0 - Self::exp::<FAST>(-dt_ms / p.cmd_tau);
        for j in 0..N_NEURONS {
            if self.ablated[j] {
                self.s[j] = 0.0;
            } else {
                let act = self.act[j];
                self.s[j] += (act - self.s[j]) * a_s;
                if self.adaptive[j] {
                    let r0 = if self.command[j] { self.rest[j].min(0.5) } else { self.rest[j] };
                    let target = ((act - r0) * (1.0 / (1.0 - r0))).max(0.0);
                    self.adapt[j] += (target - self.adapt[j]) * if self.command[j] { a_cmd } else { a_adapt };
                }
            }
        }
        std::mem::swap(&mut self.v, &mut self.v_next);
    }
}
