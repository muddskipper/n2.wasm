//! The living worm: neuron network + muscles + body + sensing, on an unbounded 2D surface.
//!
//! Everything flows through the network. Motor-neuron voltage drives muscles
//! through the real neuromuscular junctions (GABA neurons inhibit), muscles bend
//! the body, and the body's curvature feeds back as proprioceptive current into
//! the B-type (forward) and A-type (backward) motor neurons. Touch and
//! chemosensation inject current into the sensory neurons. Spontaneous activity
//! comes from the network's OU noise.

use crate::body::{Body, NSEG};
use crate::connectome::{Connectome, N_NEURONS};
use crate::decide::{Decider, Senses};
use crate::metrics::GaitMetrics;
use crate::neurons::{Network, Params};
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Site {
    Head,
    Tail,
}

/// Global gains; per-synapse weights are never fitted.
#[derive(Clone, Copy, Debug)]
pub struct WorldParams {
    pub net: Params,
    /// Curvature (1/BL) per unit muscle activation.
    pub muscle_gain: f32,
    pub muscle_tau_ms: f32,
    /// pA per (1/BL) of sensed curvature.
    pub proprio_gain: f32,
    /// Segments between a motor neuron and the segment whose bend it senses.
    pub proprio_lag: f32,
    /// Tonic current into AVB (forward drive), pA.
    pub bias_avb: f32,
    pub touch_current: f32,
    pub chemo_gain: f32,
    /// Scale of the AVA<->AVB inhibitory override edges (mutual exclusion of gaits).
    pub cmd_mutual: f32,
    /// Strength of the wired command-interneuron (AVA, AVB, AVD, AVE, PVC) contacts onto the A/B motor
    /// neurons, chemical and electrical, relative to all others. One fitted number; 1 = synapse counts.
    pub cmd_out: f32,
    /// > 0: food neurons get `chemo_adapt` pA times the relative change in concentration (fast average minus
    /// slow average, over their sum), so they adapt and AWC is included. 0 = the old raw dC/dt input.
    pub chemo_adapt: f32,
    /// Strength of synapses onto neurons that drive no muscle, relative to those that do. One number for the whole
    /// network, fitted: the wiring gives synapse counts, not strengths. 1 = the same everywhere.
    pub chem_inter: f32,
    /// Strength of the gap junctions from the anterior touch cells (ALM, AVM) to AVD relative to their wired weight, fitted.
    pub touch_gap: f32,
}

const TUNED: &str = include_str!("../data/tuned.json");

/// Parse a flat `{"key": number, ...}` JSON object (no nesting, no serde).
fn parse_flat(s: &str) -> HashMap<String, f32> {
    let mut m = HashMap::new();
    let mut rest = s;
    while let Some(q) = rest.find('"') {
        let after = &rest[q + 1..];
        let Some(e) = after.find('"') else { break };
        let key = &after[..e];
        let tail = &after[e + 1..];
        let Some(c) = tail.find(':') else { break };
        let num: String = tail[c + 1..]
            .trim_start()
            .chars()
            .take_while(|ch| ch.is_ascii_digit() || matches!(ch, '-' | '+' | '.' | 'e' | 'E'))
            .collect();
        if let Ok(v) = num.parse::<f32>() {
            m.insert(key.to_string(), v);
        }
        rest = &tail[c + 1..];
    }
    m
}

/// Parameter keys. Ids 0..6 are fixed by the wasm `set_param`/`get_param` contract.
pub const PARAM_KEYS: [&str; 14] = [
    "muscle_gain", "proprio_gain", "noise_sigma", "gap_scale", "chem_scale", "muscle_tau_ms",
    "proprio_lag", "bias_avb", "touch_current", "chemo_gain", "cmd_mutual", "g_adapt", "tau_adapt", "g_plat",
];

impl WorldParams {
    pub fn get(&self, key: &str) -> Option<f32> {
        Some(match key {
            "muscle_gain" => self.muscle_gain,
            "proprio_gain" => self.proprio_gain,
            "noise_sigma" => self.net.noise_sigma,
            "gap_scale" => self.net.gap_scale,
            "chem_scale" => self.net.chem_scale,
            "muscle_tau_ms" => self.muscle_tau_ms,
            "proprio_lag" => self.proprio_lag,
            "bias_avb" => self.bias_avb,
            "touch_current" => self.touch_current,
            "chemo_gain" => self.chemo_gain,
            "cmd_mutual" => self.cmd_mutual,
            "cmd_out" => self.cmd_out,
            "chemo_adapt" => self.chemo_adapt,
            "chem_inter" => self.chem_inter,
            "touch_gap" => self.touch_gap,
            "g_adapt" => self.net.g_adapt,
            "tau_adapt" => self.net.tau_adapt,
            "g_plat" => self.net.g_plat,
            "homeo" => self.net.homeo,
            "motor_offset" => self.net.motor_offset,
            "cmd_plat" => self.net.cmd_plat,
            "cmd_adapt" => self.net.cmd_adapt,
            "cmd_tau" => self.net.cmd_tau,
            "cmd_offset" => self.net.cmd_offset,
            _ => return None,
        })
    }

    /// Set a parameter by key; false if the key is unknown.
    pub fn set(&mut self, key: &str, v: f32) -> bool {
        match key {
            "muscle_gain" => self.muscle_gain = v,
            "proprio_gain" => self.proprio_gain = v,
            "noise_sigma" => self.net.noise_sigma = v,
            "gap_scale" => self.net.gap_scale = v,
            "chem_scale" => self.net.chem_scale = v,
            "muscle_tau_ms" => self.muscle_tau_ms = v,
            "proprio_lag" => self.proprio_lag = v,
            "bias_avb" => self.bias_avb = v,
            "touch_current" => self.touch_current = v,
            "chemo_gain" => self.chemo_gain = v,
            "cmd_mutual" => self.cmd_mutual = v,
            "cmd_out" => self.cmd_out = v,
            "chemo_adapt" => self.chemo_adapt = v,
            "chem_inter" => self.chem_inter = v,
            "touch_gap" => self.touch_gap = v,
            "g_adapt" => self.net.g_adapt = v,
            "tau_adapt" => self.net.tau_adapt = v,
            "g_plat" => self.net.g_plat = v,
            "homeo" => self.net.homeo = v,
            "motor_offset" => self.net.motor_offset = v,
            "cmd_plat" => self.net.cmd_plat = v,
            "cmd_adapt" => self.net.cmd_adapt = v,
            "cmd_tau" => self.net.cmd_tau = v,
            "cmd_offset" => self.net.cmd_offset = v,
            _ => return false,
        }
        true
    }

    pub fn from_flat(s: &str) -> WorldParams {
        let m = parse_flat(s);
        let g = |k: &str, d: f32| m.get(k).copied().unwrap_or(d);
        let mut net = Params::default();
        net.gap_scale = g("gap_scale", net.gap_scale);
        net.chem_scale = g("chem_scale", net.chem_scale);
        net.noise_sigma = g("noise_sigma", net.noise_sigma);
        net.g_adapt = g("g_adapt", 0.2);
        net.tau_adapt = g("tau_adapt", 800.0);
        net.g_plat = g("g_plat", 0.2);
        net.homeo = g("homeo", 0.0);
        net.motor_offset = g("motor_offset", 0.0);
        net.cmd_plat = g("cmd_plat", net.cmd_plat);
        net.cmd_adapt = g("cmd_adapt", net.cmd_adapt);
        net.cmd_tau = g("cmd_tau", net.cmd_tau);
        net.cmd_offset = g("cmd_offset", net.cmd_offset);
        WorldParams {
            net,
            muscle_gain: g("muscle_gain", 3.0),
            muscle_tau_ms: g("muscle_tau_ms", 80.0),
            proprio_gain: g("proprio_gain", 1.0),
            proprio_lag: g("proprio_lag", 2.0),
            bias_avb: g("bias_avb", 3.0),
            touch_current: g("touch_current", 10.0),
            chemo_gain: g("chemo_gain", 20.0),
            cmd_mutual: g("cmd_mutual", 1.0),
            cmd_out: g("cmd_out", 1.0),
            chemo_adapt: g("chemo_adapt", 0.0),
            chem_inter: g("chem_inter", 1.0),
            touch_gap: g("touch_gap", 1.0),
        }
    }

    pub fn to_flat(&self) -> String {
        format!(
            "{{\n  \"muscle_gain\": {},\n  \"muscle_tau_ms\": {},\n  \"proprio_gain\": {},\n  \"proprio_lag\": {},\n  \"bias_avb\": {},\n  \"touch_current\": {},\n  \"chemo_gain\": {},\n  \"cmd_mutual\": {},\n  \"gap_scale\": {},\n  \"chem_scale\": {},\n  \"noise_sigma\": {},\n  \"g_adapt\": {},\n  \"tau_adapt\": {},\n  \"g_plat\": {},\n  \"homeo\": {},\n  \"motor_offset\": {},\n  \"cmd_out\": {},\n  \"chemo_adapt\": {},\n  \"cmd_plat\": {},\n  \"cmd_adapt\": {},\n  \"cmd_tau\": {},\n  \"cmd_offset\": {},\n  \"chem_inter\": {},\n  \"touch_gap\": {}\n}}\n",
            self.muscle_gain, self.muscle_tau_ms, self.proprio_gain, self.proprio_lag, self.bias_avb,
            self.touch_current, self.chemo_gain, self.cmd_mutual, self.net.gap_scale, self.net.chem_scale,
            self.net.noise_sigma, self.net.g_adapt, self.net.tau_adapt, self.net.g_plat,
            self.net.homeo, self.net.motor_offset, self.cmd_out, self.chemo_adapt,
            self.net.cmd_plat, self.net.cmd_adapt, self.net.cmd_tau, self.net.cmd_offset, self.chem_inter, self.touch_gap
        )
    }
}

impl Default for WorldParams {
    fn default() -> WorldParams {
        WorldParams::from_flat(TUNED)
    }
}

#[derive(Clone, Copy)]
struct PropTarget {
    neuron: usize,
    /// +1 dorsal-side neuron, -1 ventral-side neuron (from its NMJ weights).
    side: f32,
    /// Segment whose curvature it senses (and, with weight `frac`, the next one down the body).
    sense: usize,
    frac: f32,
}

const POKE_MS: f32 = 400.0;
/// Current (pA) injected into a neuron the user fires from the connectome viewer, and for how long (ms).
const STIM_CURRENT: f32 = 100.0;
const STIM_MS: f32 = 400.0;
const FOOD_LENGTH_BL: f32 = 3.0;
/// Averaging times (s) of the two concentration traces, and the level below which contrast fades out.
const CHEMO_FAST_S: f32 = 0.5;
const CHEMO_SLOW_S: f32 = 10.0;
const CHEMO_FLOOR: f32 = 0.02;
/// The worm eats while its head tip is inside the lawn core (body lengths) and it is not backing
/// away; one lawn lasts FOOD_EAT_SECONDS of continuous feeding.
const FOOD_EAT_RADIUS: f32 = 0.32;
/// Basal slowing response: on food the gait amplitude drops by this fraction, so the worm lingers and grazes.
const FEED_SLOW: f32 = 0.85;
const FOOD_EAT_SECONDS: f32 = 45.0;
/// Pharyngeal pumping rate (Hz): fast in food, slow off it (Avery & Horvitz 1990).
const PUMP_ON_HZ: f32 = 3.5;
const PUMP_OFF_HZ: f32 = 0.7;
/// pA of AFD drive per (degC/BL) of left-right temperature difference across the head (signed by seek).
const THERMO_GAIN: f32 = 6.0;
/// Width (degC) of the switch between seeking warmth (colder than the cultivation temperature)
/// and seeking cold (warmer than it).
const THERMO_WIDTH: f32 = 1.5;
/// Half the separation (BL) of the left and right AFD sensory endings across the head.
const AFD_HALF_SPAN: f32 = 0.02;
/// Neck curvature bias (1/BL) per (degC/BL) of lateral temperature gradient (left minus right of
/// the body axis from segment 12 to the tip). The sign was fixed empirically (it is negative now that the head no longer holds a constant bend): it turns the worm toward its warmer
/// side when seeking warmth. It fades over the first few segments, like weathervane steering
/// (Ikeda et al. 2020).
const THERMO_STEER: f32 = -20.0;
/// Set by trial so that the worm's path is straight on average (see `Shortcuts::trim`).
const TRIM: f32 = 0.0;
const THERMO_STEER_DECAY_SEG: f32 = 2.5;
/// Real worms swing the head and neck through a larger angle than the mid-body (smaller, more
/// compliant muscles and a free end). The first segments' muscle drive is scaled up by
/// 1 + HEAD_BOOST exp(-k / HEAD_BOOST_SEGMENTS).
/// Amplitude of the head's extension of the body wave, relative to segment HEAD_REF.
/// Food-steering gain; the sign was set by trial, like `THERMO_STEER`.
const FOOD_STEER: f32 = -60.0;
const HEAD_BOOST: f32 = 0.3;
const HEAD_BOOST_SEGMENTS: f32 = 3.0;
/// Muscle and proprioceptive adaptation: the sustained part of each segment's dorsal-ventral drive
/// is subtracted (running mean, time constant below), so a segment whose motor neurons sit pinned on one side no
/// longer holds the body bent that way.
const ADAPT_MIN_MS: f32 = 1500.0;
const ADAPT_MAX_MS: f32 = 40_000.0;
/// The motor neurons of the head and neck sit on a saturated plateau in this network and carry no
/// rhythm, so the head would stay straight. In the animal the head is the leading edge of the same
/// travelling wave, so the first HEAD_REF segments are driven by the wave measured at segment
/// HEAD_REF, advanced in phase by PHASE_PER_SEG per segment (wavelength about 1.2 body lengths over
/// 24 segments) at the gait angular frequency. Advancing a sinusoid by phi is x cos(phi) + x' sin(phi) / w.
const HEAD_REF: usize = 9;
/// Food and temperature input (pA per unit of relative change, pA per degC/s) while the behaviour layer is on.
const DECIDE_SMELL_PA: f32 = 30.0;
const DECIDE_WARMTH_PA: f32 = 40.0;
/// AVB voltage (mV) at the plain crawl, and how much pace follows from each mV around it.
const AVB_CRUISE_MV: f32 = -17.8;
const PACE_PER_MV: f32 = 0.1;
/// Part of the feeding amplitude cut that remains while the behaviour layer slows the worm on food instead.
const DECIDE_FEED_CUT: f32 = 0.5;
/// Head this close to the middle of the food (BL) counts as on the lawn.
const DECIDE_LAWN_RADIUS: f32 = 0.6;
const HEAD_CAST_DECAY_SEG: f32 = 2.8;
const PHASE_PER_SEG: f32 = std::f32::consts::TAU / (24.0 * 0.65); // real crawling wavelength 0.65 BL (Fang-Yen 2010)
const GAIT_OMEGA: f32 = std::f32::consts::TAU * 0.3; // real crawling frequency 0.30 Hz (Fang-Yen 2010)

/// A linear temperature field on the plate: T(x, y) = t0 + gx x + gy y (degC, x/y in body lengths),
/// and the temperature `tc` the animal was cultivated at (its preferred temperature).
#[derive(Clone, Copy, Debug)]
pub struct Thermal {
    pub t0: f32,
    pub gx: f32,
    pub gy: f32,
    pub tc: f32,
}

impl Thermal {
    pub fn at(&self, x: f32, y: f32) -> f32 {
        self.t0 + self.gx * x + self.gy * y
    }
    /// +1 when colder than `tc` (warming is good), -1 when warmer (warming is bad), 0 at `tc`.
    pub fn seek(&self, t: f32) -> f32 {
        -((t - self.tc) / THERMO_WIDTH).tanh()
    }
}
/// The scripted parts of the model: behaviour imposed by formula instead of coming out of the wiring.
/// Runtime switches so each one can be measured and turned off. Defaults are the shipped behaviour.
#[derive(Clone, Copy, Debug)]
pub struct Shortcuts {
    /// Gain of the head-wave extension (0 = the head is driven only by its own muscles).
    pub head_wave: f32,
    /// Multiplies the phase lead of the head wave; -1 makes the script run tail to head (test only).
    pub head_dir: f32,
    /// Amplitude cut while the head is on food.
    pub feed_slow: f32,
    /// Temperature steering added straight to the neck, bypassing the network.
    pub thermo_steer: f32,
    /// Constant bend (1/BL, + = left) along the whole body that cancels the lean the fitted wiring gives the wave.
    pub trim: f32,
    /// Direction switch (0 = off, 1 = on): while AVA is more than half active, the motor circuit is applied to the body
    /// back to front (each neuron senses and drives the mirror-image segment), so the same wave runs tail to head.
    /// When and for how long AVA is active comes from the network; the flip itself is imposed.
    pub mirror: f32,
    /// Food steering added straight to the neck, bypassing the network: this times the relative concentration
    /// difference across the head (1/BL). 0 = off.
    pub food_steer: f32,
}

impl Default for Shortcuts {
    fn default() -> Shortcuts {
        Shortcuts { head_wave: 0.8, head_dir: 1.0, feed_slow: FEED_SLOW, thermo_steer: THERMO_STEER, trim: TRIM, mirror: 1.0, food_steer: FOOD_STEER }
    }
}

/// Smooth crawling: the muscles work against the agar, and the changes that keep the gait in range with that load.
#[derive(Clone, Copy, Debug)]
pub struct Glide {
    /// Time a crawl-sized bend takes to follow the muscles against the agar's drag (ms).
    pub load_ms: f32,
    /// Speed of the motor neurons' adaptation, to win back the rhythm the load slows down.
    pub pace: f32,
    /// Smoothing of the wave speed that the scripted head follows (ms; 40 as launched).
    pub head_ms: f32,
    /// Extra passes of muscle-to-muscle smoothing along the body.
    pub spread: usize,
    /// Muscle strength relative to the launched worm, and how much more of it the tail end gets than the head end.
    pub gain: f32,
    pub tail: f32,
    /// Strength of the scripted head swing, and the wavelength (BL) it assumes.
    pub head_wave: f32,
    pub head_len: f32,
    /// Muscle time constant and strength of the sensed bend, relative to `muscle_tau_ms` and `proprio_gain` (so those
    /// two still work as live settings).
    pub muscle_slow: f32,
    pub proprio: f32,
}

impl Default for Glide {
    fn default() -> Glide {
        // Fitted to the steady forward crawl of real worms (see tools/raw/SOURCES.md), not measured one by one.
        Glide { load_ms: 360.0, pace: 1.7, head_ms: 100.0, spread: 3, gain: 1.65, tail: 0.83, head_wave: 0.88, head_len: 0.53, muscle_slow: 1.9631471, proprio: 0.5916594 }
    }
}

/// How fast the direction switch flips over.
const MIRROR_MS: f32 = 100.0;

/// `x` blended with its own mirror image along the body; `m` = 1 is fully mirrored.
fn mirrored(x: &[f32; NSEG], m: f32) -> [f32; NSEG] {
    std::array::from_fn(|k| (1.0 - m) * x[k] + m * x[NSEG - 1 - k])
}

/// Time between body/muscle/sensing updates.
const BODY_STEP_MS: f64 = 1.0;

#[derive(Clone)]
pub struct World {
    names: Vec<String>,
    net: Network,
    body: Body,
    metrics: GaitMetrics,
    wp: WorldParams,
    pub shortcuts: Shortcuts,
    /// Smooth crawling (see `Glide`); None = as launched.
    pub glide: Option<Glide>,
    cmd_out_set: f32,
    chem_inter_set: f32,
    // wiring
    nmj: Vec<(u16, u16, f32)>, // neuron, muscle, signed weight
    kinds: Vec<(usize, bool, f32, f32)>, // motor neuron, is_b, seg, side
    prop: Vec<PropTarget>,
    idx: Named,
    // state
    muscle: [f32; 2 * NSEG],
    drive: [f32; NSEG],
    drive_base: [f32; NSEG],
    ref_prev: f32,
    ref_rate: f32,
    wave_dir: f32,
    /// 0 = circuit applied head to tail, 1 = fully mirrored (see `Shortcuts::mirror`).
    flip: f32,
    i_ext: Vec<f32>,
    acc_ms: f64,
    sim_ms: f64,
    poke_head_ms: f32,
    /// Remaining stimulation time per neuron (ms), set from the connectome viewer.
    stim_ms: Vec<f32>,
    poke_tail_ms: f32,
    food: Option<(f32, f32)>,
    c_prev: f32,
    food_left: f32,
    eating: bool,
    pump_phase: f32,
    pump_hz: f32,
    /// 0..1 how far the basal slowing response has developed (eases toward 1 inside the lawn).
    feed_slow: f32,
    chemo_rate: f32,
    /// Fast and slow running averages of the concentration at the head.
    c_fast: f32,
    c_slow: f32,
    thermal: Option<Thermal>,
    sine_bypass: bool,
    sine_dir: f32,
    // metrics-vector state
    path_len: f32,
    last_center: (f32, f32),
    reversing: bool,
    reversals: u32,
    rev_check_ms: f64,
    groups: Groups,
    /// The behaviour layer (see `decide.rs`); None = the plain crawl.
    decide: Option<Decider>,
    seed: u64,
    pace: f32,
    avb_slow: f32,
    /// Slow averages of the smell and temperature neurons, and the last temperature mismatch.
    smell_base: f32,
    warmth_base: f32,
    mismatch: Option<f32>,
    warming: f32,
}

/// Neuron indices by coarse role, for the group-mean metrics.
#[derive(Clone)]
struct Groups {
    sensory: Vec<usize>,
    inter: Vec<usize>,
    motor: Vec<usize>,
    ava: [usize; 2],
    avb: [usize; 2],
}

/// Number of floats in `World::metrics_vector` (the wasm metrics buffer layout).
pub const METRIC_COUNT: usize = 21;

/// Speed (BL/s) below which the worm counts as reversing, with hysteresis.
const REVERSE_ENTER_BL_S: f32 = -0.08;
const REVERSE_EXIT_BL_S: f32 = -0.02;
/// The speed estimate needs a full metrics window before it means anything.
const REVERSAL_WARMUP_MS: f64 = 6000.0;

/// Sensory neuron classes (standard C. elegans anatomy); motor = A/B/D/V/AS/VC types by name.
const SENSORY_CLASSES: [&str; 38] = [
    "ADE", "ADF", "ADL", "AFD", "AQR", "ASE", "ASG", "ASH", "ASI", "ASJ", "ASK", "AUA", "AWA", "AWB", "AWC",
    "BAG", "CEP", "FLP", "IL2", "OLL", "OLQ", "PDE", "PHA", "PHB", "PHC", "PLM", "PQR", "PVD", "URX", "URY",
    "ALM", "AVM", "PVM", "SDQ", "ALN", "PLN", "IL1", "URA",
];

fn classify(name: &str) -> u8 {
    let digits_after = |pre: &str| name.starts_with(pre) && name.len() > pre.len() && name[pre.len()..].chars().all(|c| c.is_ascii_digit());
    if ["DA", "DB", "DD", "VA", "VB", "VC", "VD", "AS"].iter().any(|p| digits_after(p)) {
        2
    } else if SENSORY_CLASSES.iter().any(|p| name.starts_with(p)) {
        0
    } else {
        1
    }
}

#[derive(Clone)]
struct Named {
    avbl: usize,
    avbr: usize,
    touch_head: [usize; 3],
    touch_tail: [usize; 2],
    ase: [usize; 2],
    awa: [usize; 2],
    awc: [usize; 2],
    afd: [usize; 2],
}

impl World {
    pub fn new(seed: u64) -> World {
        World::with_params(seed, WorldParams::default())
    }

    /// The launched worm; with the `page` feature, the worm the page shows (smooth crawl, and the behaviour layer
    /// from the end of the page's hidden start), so that tests and experiments can run on it unchanged.
    pub fn with_params(seed: u64, wp: WorldParams) -> World {
        let mut w = World::launched(seed, wp);
        w.set_glide(cfg!(feature = "page"));
        w
    }

    fn launched(seed: u64, wp: WorldParams) -> World {
        let c = Connectome::embedded();
        let ix = |n: &str| c.index_of(n).unwrap_or_else(|| panic!("neuron {n} missing"));
        let idx = Named {
            avbl: ix("AVBL"),
            avbr: ix("AVBR"),
            touch_head: [ix("ALML"), ix("ALMR"), ix("AVM")],
            touch_tail: [ix("PLML"), ix("PLMR")],
            ase: [ix("ASEL"), ix("ASER")],
            awa: [ix("AWAL"), ix("AWAR")],
            awc: [ix("AWCL"), ix("AWCR")],
            afd: [ix("AFDL"), ix("AFDR")],
        };
        let mut net = Network::new(&c, wp.net, seed);

        // Neuromuscular junctions with sign (GABA = inhibitory).
        let nmj: Vec<(u16, u16, f32)> =
            c.nmj.iter().map(|e| (e.neuron, e.muscle, e.w * c.sign[e.neuron as usize] as f32)).collect();

        // Per motor neuron: segment centroid and dorsal/ventral side from its NMJs.
        let mut acc: HashMap<usize, (f32, f32, f32)> = HashMap::new(); // w, w*seg, w*side
        for e in &c.nmj {
            let a = acc.entry(e.neuron as usize).or_insert((0.0, 0.0, 0.0));
            a.0 += e.w;
            a.1 += e.w * (e.muscle / 2) as f32;
            a.2 += e.w * if e.muscle % 2 == 0 { 1.0 } else { -1.0 };
        }
        let mut kinds = vec![];
        let is = |name: &str, pre: &str| name.starts_with(pre) && name[pre.len()..].chars().all(|ch| ch.is_ascii_digit());
        for (i, name) in c.names.iter().enumerate() {
            let class_b = is(name, "DB") || is(name, "VB");
            let class_a = is(name, "DA") || is(name, "VA");
            if !(class_a || class_b) {
                continue;
            }
            if let Some(&(w, ws, wd)) = acc.get(&i) {
                kinds.push((i, class_b, ws / w, wd / w));
            }
        }
        // Intrinsic oscillation (plateau + slow adaptation) in the excitatory A/B motor neurons.
        for (i, name) in c.names.iter().enumerate() {
            if ["DA", "DB", "VA", "VB"].iter().any(|p| is(name, p)) {
                net.set_adaptive(i, true);
            }
        }
        // AVA holds a reversal for a while after its input ends, then lets go.
        net.set_command(ix("AVAL"));
        net.set_command(ix("AVAR"));

        let mut w = World {
            names: c.names.clone(),
            net,
            body: Body::new(),
            metrics: GaitMetrics::new(),
            wp,
            shortcuts: Shortcuts::default(),
            cmd_out_set: 1.0,
            chem_inter_set: 1.0,
            nmj,
            kinds,
            prop: vec![],
            idx,
            muscle: [0.0; 2 * NSEG],
            drive: [0.0; NSEG],
            drive_base: [0.0; NSEG],
            ref_prev: 0.0,
            ref_rate: 0.0,
            wave_dir: 1.0,
            flip: 0.0,
            i_ext: vec![0.0; N_NEURONS],
            acc_ms: 0.0,
            sim_ms: 0.0,
            poke_head_ms: 0.0,
            stim_ms: vec![0.0; N_NEURONS],
            poke_tail_ms: 0.0,
            food: None,
            c_prev: 0.0,
            food_left: 0.0,
            eating: false,
            pump_phase: 0.0,
            pump_hz: PUMP_OFF_HZ,
            feed_slow: 0.0,
            chemo_rate: 0.0,
            c_fast: 0.0,
            c_slow: 0.0,
            thermal: None,
            sine_bypass: false,
            sine_dir: 1.0,
            path_len: 0.0,
            last_center: (0.0, 0.0),
            reversing: false,
            reversals: 0,
            rev_check_ms: 0.0,
            groups: Groups { sensory: vec![], inter: vec![], motor: vec![], ava: [0; 2], avb: [0; 2] },
            decide: None,
            glide: None,
            seed,
            pace: 1.0,
            avb_slow: AVB_CRUISE_MV,
            smell_base: 0.0,
            warmth_base: 0.0,
            mismatch: None,
            warming: 0.0,
        };
        for (i, name) in w.names.iter().enumerate() {
            match classify(name) {
                0 => w.groups.sensory.push(i),
                2 => w.groups.motor.push(i),
                _ => w.groups.inter.push(i),
            }
        }
        w.groups.ava = [ix("AVAL"), ix("AVAR")];
        w.groups.avb = [ix("AVBL"), ix("AVBR")];
        w.last_center = w.body.center();
        w.apply_params();
        w.refresh_inputs(); // initial bias currents
        w
    }

    fn apply_params(&mut self) {
        let wp = self.wp;
        self.net.set_params(wp.net);
        // The sensed position is `proprio_lag` segments anterior (B class) or posterior (A class) of the
        // neuron's own segment, interpolated between the two nearest segments so the lag is continuous.
        let lag = wp.proprio_lag.max(0.0);
        self.prop = self
            .kinds
            .iter()
            .filter_map(|&(neuron, is_b, seg, side)| {
                // the neuron's own segment is its NMJ centroid rounded to a whole segment, so integer lags are exact
                let own = seg.round();
                let pos = if is_b { own - lag } else { own + lag };
                (pos >= 0.0 && pos <= (NSEG - 1) as f32).then(|| {
                    let lo = pos.floor();
                    PropTarget { neuron, side, sense: lo as usize, frac: pos - lo }
                })
            })
            .collect();
        if wp.chem_inter != self.chem_inter_set {
            self.chem_inter_set = wp.chem_inter;
            let posts: Vec<usize> = (0..N_NEURONS).filter(|&i| !self.nmj.iter().any(|n| n.0 as usize == i)).collect();
            self.net.scale_chem_onto(&posts, wp.chem_inter);
        }
        // Mutual exclusion of forward/backward command neurons.
        let names = &self.names;
        let ix = |n: &str| names.iter().position(|x| x == n).unwrap();
        for (pre, post) in [
            ("AVBL", "AVAL"), ("AVBL", "AVAR"), ("AVBR", "AVAL"), ("AVBR", "AVAR"),
            ("AVBL", "AVDL"), ("AVBL", "AVDR"), ("AVBR", "AVDL"), ("AVBR", "AVDR"),
            ("AVAL", "AVBL"), ("AVAL", "AVBR"), ("AVAR", "AVBL"), ("AVAR", "AVBR"),
            ("AVAL", "PVCL"), ("AVAL", "PVCR"), ("AVAR", "PVCL"), ("AVAR", "PVCR"),
            ("PVCL", "AVAL"), ("PVCL", "AVAR"), ("PVCR", "AVAL"), ("PVCR", "AVAR"),
            ("PVCL", "AVDL"), ("PVCL", "AVDR"), ("PVCR", "AVDL"), ("PVCR", "AVDR"),
        ] {
            self.net.override_edge(ix(pre), ix(post), true, wp.cmd_mutual);
        }
        // Assumed: touch cells inhibit the opposing command neurons through their chemical synapses. The connectome
        // gives no signs; Wicks et al. 1996 likewise had to predict this circuit's signs from behaviour.
        for (pres, posts) in [(&["ALML", "ALMR", "AVM"][..], ["AVBL", "AVBR", "PVCL", "PVCR"]), (&["PLML", "PLMR"][..], ["AVAL", "AVAR", "AVDL", "AVDR"])] {
            for pre in pres {
                for post in posts {
                    self.net.override_edge(ix(pre), ix(post), true, wp.chem_inter);
                }
            }
        }
        for t in ["ALML", "ALMR", "AVM"] {
            for d in ["AVDL", "AVDR"] {
                self.net.scale_gap(ix(t), ix(d), wp.touch_gap);
            }
        }
        if wp.cmd_out != self.cmd_out_set {
            self.cmd_out_set = wp.cmd_out;
            let cmd: Vec<usize> = ["AVA", "AVB", "AVD", "AVE", "PVC"].iter().flat_map(|c| [ix(&format!("{c}L")), ix(&format!("{c}R"))]).collect();
            for &(m, ..) in &self.kinds {
                for &c in &cmd {
                    self.net.override_edge(c, m, false, wp.cmd_out);
                    self.net.scale_gap(c, m, wp.cmd_out);
                }
            }
        }
    }

    pub fn set_params(&mut self, wp: &WorldParams) {
        self.wp = *wp;
        self.apply_params();
    }

    /// Experiment hook: set one chemical synapse (see `Network::override_edge`). False if there is no such edge.
    pub fn override_edge(&mut self, pre: usize, post: usize, inhibitory: bool, scale: f32) -> bool {
        self.net.override_edge(pre, post, inhibitory, scale)
    }

    /// Experiment hook: scale the gap junction between two neurons relative to its wired weight.
    pub fn scale_gap(&mut self, a: usize, b: usize, scale: f32) {
        self.net.scale_gap(a, b, scale);
    }

    pub fn params(&self) -> WorldParams {
        self.wp
    }

    pub fn poke(&mut self, s: Site) {
        match s {
            Site::Head => self.poke_head_ms = POKE_MS,
            Site::Tail => self.poke_tail_ms = POKE_MS,
        }
    }

    /// Drive one neuron with a current pulse (fire it), like a stimulating electrode.
    pub fn stimulate(&mut self, neuron: usize) {
        if neuron < N_NEURONS {
            self.stim_ms[neuron] = STIM_MS;
        }
    }

    pub fn ablate(&mut self, neuron: usize) {
        self.net.set_ablated(neuron, true);
    }

    /// Clamp a neuron to rest (`on`) or release it again.
    pub fn set_ablated(&mut self, neuron: usize, on: bool) {
        self.net.set_ablated(neuron, on);
    }

    /// Switch the slow behaviour layer on or off (off = the plain crawl).
    pub fn set_deciding(&mut self, on: bool) {
        self.decide = on.then(|| Decider::new(self.seed));
        (self.pace, self.avb_slow) = (1.0, AVB_CRUISE_MV);
        self.net.gait_pace = self.glide.map_or(1.0, |g| g.pace);
        (self.smell_base, self.warmth_base) = (self.smell_mv(), self.warmth_mv());
    }
    /// Switch smooth crawling on or off (off = as launched). Best before the worm settles.
    pub fn set_glide(&mut self, on: bool) {
        self.glide = on.then(Glide::default);
        self.net.gait_pace = self.pace * self.glide.map_or(1.0, |g| g.pace);
    }
    pub fn decider_mut(&mut self) -> Option<&mut Decider> {
        self.decide.as_mut()
    }
    pub fn deciding(&self) -> Option<&Decider> {
        self.decide.as_ref()
    }
    /// Pace of the crawl's rhythm (1 = the plain crawl).
    pub fn pace(&self) -> f32 {
        self.pace
    }
    /// ASEL against ASER, and AFD: the voltages the behaviour layer reads.
    pub fn smell_mv(&self) -> f32 {
        self.net.v[self.idx.ase[0]] - self.net.v[self.idx.ase[1]]
    }
    pub fn warmth_mv(&self) -> f32 {
        0.5 * (self.net.v[self.idx.afd[0]] + self.net.v[self.idx.afd[1]])
    }

    /// One update of the behaviour layer: read the sensory neurons and AVB, set the pace.
    fn decide_update(&mut self, bdt: f32, steer: f32) {
        let h = self.body.head();
        let on_food = self.food.map_or(false, |(x, y)| (h.0 - x).hypot(h.1 - y) < DECIDE_LAWN_RADIUS);
        let eating = self.feed_slow > 0.5;
        let dt = bdt * 1e-3;
        let (smell, warmth, avb) = (self.smell_mv(), self.warmth_mv(), 0.5 * (self.net.v[self.idx.avbl] + self.net.v[self.idx.avbr]));
        let m = self.head_temperature().zip(self.thermal).map(|(t, th)| (t - th.tc).abs());
        if let (Some(a), Some(b)) = (m, self.mismatch) {
            self.warming += ((b - a) / dt - self.warming) * (1.0 - (-dt / 0.5).exp()); // + = getting closer to what it likes
        } else {
            self.warming = 0.0;
        }
        self.mismatch = m;
        let Some(d) = self.decide.as_mut() else { return };
        self.avb_slow += (avb - self.avb_slow) * (1.0 - (-dt / 0.3).exp());
        self.pace = (1.0 + PACE_PER_MV * (self.avb_slow - AVB_CRUISE_MV)).clamp(0.03, 1.6);
        self.net.gait_pace = self.pace * self.glide.map_or(1.0, |g| g.pace);
        d.step(dt, Senses { smell: smell - self.smell_base, warmth: warmth - self.warmth_base, steer, on_food, eating, pace: self.pace });
        let k = 1.0 - (-dt / 8.0).exp();
        self.smell_base += (smell - self.smell_base) * k;
        self.warmth_base += (warmth - self.warmth_base) * k;
    }

    /// Put a temperature field on the plate (None removes it). The worm's thermosensory neurons
    /// (AFD) then see the warming rate at its head, signed by whether it is colder or warmer than `tc`.
    pub fn set_thermal(&mut self, t: Option<Thermal>) {
        self.thermal = t;
    }

    /// Temperature at the head tip, if there is a field.
    pub fn head_temperature(&self) -> Option<f32> {
        self.thermal.map(|t| {
            let h = self.body.head();
            t.at(h.0, h.1)
        })
    }

    /// Temperatures sensed by the left and right AFD endings (degC), and the head direction's
    /// left normal. The sensors sit `AFD_HALF_SPAN` to either side of the head tip.
    /// Points `AFD_HALF_SPAN` to the left and right of the head tip.
    fn nose_sides(&self) -> [(f32, f32); 2] {
        let b = &self.body;
        let h = b.head();
        let (ux, uy) = (h.0 - b.x[12], h.1 - b.y[12]);
        let n = ux.hypot(uy).max(1e-6);
        let (nx, ny) = (-uy / n, ux / n); // left of the head direction
        [1.0, -1.0].map(|s| (h.0 + s * nx * AFD_HALF_SPAN, h.1 + s * ny * AFD_HALF_SPAN))
    }

    fn afd_temperatures(&self) -> Option<(f32, f32)> {
        let th = self.thermal?;
        let [l, r] = self.nose_sides();
        Some((th.at(l.0, l.1), th.at(r.0, r.1)))
    }

    /// Neck bias (1/BL) from the food-steering shortcut.
    fn food_bias(&self) -> f32 {
        if self.shortcuts.food_steer == 0.0 || self.food.is_none() {
            return 0.0;
        }
        let [l, r] = self.nose_sides().map(|p| self.concentration_at(p));
        self.shortcuts.food_steer * (l - r) / (2.0 * AFD_HALF_SPAN) / (0.5 * (l + r) + CHEMO_FLOOR)
    }

    /// (lateral gradient degC/BL, head temperature degC, neck bias 1/BL); zeros without a field.
    pub fn thermal_state(&self) -> (f32, f32, f32) {
        match (self.thermal, self.afd_temperatures(), self.head_temperature()) {
            (Some(th), Some((l, r)), Some(t)) => {
                let g = (l - r) / (2.0 * AFD_HALF_SPAN);
                (g, t, self.shortcuts.thermo_steer * th.seek(t) * g)
            }
            _ => (0.0, 0.0, 0.0),
        }
    }

    pub fn set_food(&mut self, x: f32, y: f32, on: bool) {
        self.food = on.then_some((x, y));
        self.food_left = if on { 1.0 } else { 0.0 };
        self.c_prev = self.concentration();
        self.chemo_rate = 0.0;
        // a new lawn is a new scene: start adapted to it, so dropping food is not itself a signal
        // (with the behaviour layer on it is one: that is how the worm notices it)
        if self.decide.is_none() {
            (self.c_fast, self.c_slow) = (self.c_prev, self.c_prev);
        }
    }

    /// Relative change in food concentration the sensory neurons see (-1..1, + = rising).
    pub fn food_contrast(&self) -> f32 {
        (self.c_fast - self.c_slow) / (self.c_fast + self.c_slow + CHEMO_FLOOR)
    }

    /// Fraction of the lawn still uneaten (1 = untouched, 0 = gone or no food).
    pub fn food_left(&self) -> f32 {
        self.food_left
    }
    /// True while the worm is feeding.
    pub fn eating(&self) -> bool {
        self.eating
    }
    /// Pharyngeal pump phase in cycles (0..1) and current rate in Hz.
    pub fn pump(&self) -> (f32, f32) {
        (self.pump_phase, self.pump_hz)
    }

    pub fn set_noise(&mut self, on: bool) {
        self.net.noise_enabled(on);
    }

    /// Polynomial exp/sigmoid in the neuron kernel (on by default; matches exact math's behaviour, see tests/fastmath_speed.rs).
    pub fn set_fast_math(&mut self, on: bool) {
        self.net.set_fast_math(on);
    }

    /// Debug only: bypass the network with a fixed sine gait. Off by default.
    pub fn set_sine_bypass(&mut self, on: bool, direction: f32) {
        self.sine_bypass = on;
        self.sine_dir = if direction < 0.0 { -1.0 } else { 1.0 };
    }

    pub fn v(&self) -> &[f32] {
        &self.net.v
    }
    /// Half-activation voltage of each neuron (mV).
    pub fn vh(&self) -> &[f32] {
        self.net.vh()
    }
    /// Activation of every neuron (0..1): its sigmoid at the current voltage, as its synapses see it.
    pub fn activation(&self, out: &mut [f32; N_NEURONS]) {
        for ((a, v), vh) in out.iter_mut().zip(&self.net.v).zip(self.net.vh()) {
            *a = 1.0 / (1.0 + (-(v - vh) / self.wp.net.v_width).exp());
        }
    }
    pub fn body(&self) -> &Body {
        &self.body
    }
    pub fn metrics(&self) -> &GaitMetrics {
        &self.metrics
    }
    /// Per-segment target curvature currently sent to the body.
    pub fn drive(&self) -> &[f32; NSEG] {
        &self.drive
    }
    pub fn muscle(&self) -> &[f32; 2 * NSEG] {
        &self.muscle
    }
    pub fn sim_time_ms(&self) -> f64 {
        self.sim_ms
    }
    pub fn neuron_index(&self, name: &str) -> Option<usize> {
        self.names.iter().position(|n| n == name)
    }
    pub fn neuron_name(&self, i: usize) -> &str {
        &self.names[i]
    }

    fn concentration(&self) -> f32 {
        self.concentration_at(self.body.head())
    }

    fn concentration_at(&self, h: (f32, f32)) -> f32 {
        match self.food {
            None => 0.0,
            Some((fx, fy)) => {
                (-(h.0 - fx).hypot(h.1 - fy) / FOOD_LENGTH_BL).exp()
            }
        }
    }

    /// Rebuild the externally injected currents (bias, proprioception, touch, chemo).
    fn refresh_inputs(&mut self) {
        let wp = self.wp;
        self.i_ext.iter_mut().for_each(|x| *x = 0.0);
        self.i_ext[self.idx.avbl] += wp.bias_avb;
        self.i_ext[self.idx.avbr] += wp.bias_avb;
        let mut curv = self.body.curvature();
        if self.flip > 0.0 {
            curv = mirrored(&curv, self.flip);
        }
        let proprio = wp.proprio_gain * self.glide.map_or(1.0, |g| g.proprio);
        for p in &self.prop {
            let c = curv[p.sense] * (1.0 - p.frac) + curv[(p.sense + 1).min(NSEG - 1)] * p.frac;
            self.i_ext[p.neuron] += proprio * p.side * c;
        }
        for (i, t) in self.stim_ms.iter().enumerate() {
            if *t > 0.0 {
                self.i_ext[i] += STIM_CURRENT;
            }
        }
        if self.poke_head_ms > 0.0 {
            for &i in &self.idx.touch_head {
                self.i_ext[i] += wp.touch_current;
            }
        }
        if self.poke_tail_ms > 0.0 {
            for &i in &self.idx.touch_tail {
                self.i_ext[i] += wp.touch_current;
            }
        }
        // AFD: the left and right endings each report their own temperature relative to the head
        // centre, signed by whether the animal is colder or warmer than its cultivation temperature.
        if let (Some(th), Some((l, r)), Some(t)) = (self.thermal, self.afd_temperatures(), self.head_temperature()) {
            let seek = th.seek(t);
            self.i_ext[self.idx.afd[0]] += THERMO_GAIN * seek * (l - t) / AFD_HALF_SPAN * 0.1;
            self.i_ext[self.idx.afd[1]] += THERMO_GAIN * seek * (r - t) / AFD_HALF_SPAN * 0.1;
        }
        let smell_pa = if self.decide.is_some() { DECIDE_SMELL_PA } else { wp.chemo_adapt };
        if let Some(d) = &self.decide {
            for i in [self.idx.avbl, self.idx.avbr] {
                self.i_ext[i] += d.avb;
            }
            for i in self.idx.afd {
                self.i_ext[i] += DECIDE_WARMTH_PA * self.warming.clamp(-0.5, 0.5);
            }
        }
        if smell_pa > 0.0 {
            // ON cells (ASEL, AWA) depolarise when food rises, OFF cells (ASER, AWC) when it falls
            let r = smell_pa * self.food_contrast();
            for i in [self.idx.ase[0], self.idx.awa[0], self.idx.awa[1]] {
                self.i_ext[i] += r;
            }
            for i in [self.idx.ase[1], self.idx.awc[0], self.idx.awc[1]] {
                self.i_ext[i] -= r;
            }
        } else if self.food.is_some() {
            let r = wp.chemo_gain * self.chemo_rate;
            self.i_ext[self.idx.ase[0]] += r;
            self.i_ext[self.idx.ase[1]] -= r;
            self.i_ext[self.idx.awa[0]] += r;
            self.i_ext[self.idx.awa[1]] += r;
        }
    }

    /// One neural step of `dt_ms`. The body, muscles and sensing update every ~1 ms.
    pub fn step(&mut self, dt_ms: f32) {
        self.net.step(dt_ms, &self.i_ext);
        self.acc_ms += dt_ms as f64;
        self.sim_ms += dt_ms as f64;
        if self.acc_ms >= BODY_STEP_MS {
            let bdt = self.acc_ms;
            self.acc_ms = 0.0;
            self.body_update(bdt as f32);
            #[cfg(feature = "page")]
            if self.sim_ms >= 8000.0 && self.sim_ms - bdt < 8000.0 {
                self.set_deciding(true);
            }
        }
    }

    fn body_update(&mut self, bdt: f32) {
        let p = self.wp.net;
        if let Some(g) = self.glide {
            self.net.gait_pace = self.pace * g.pace;
        }
        let gdt = bdt * self.pace; // the rhythm's own clock; equal to bdt unless the behaviour layer changes the pace
        // Muscles from motor-neuron voltage through the NMJs.
        let (vh, rest) = (self.net.vh(), self.net.rest());
        let mut input = [0.0f32; 2 * NSEG];
        for &(n, m, w) in &self.nmj {
            let act = 1.0 / (1.0 + (-(self.net.v[n as usize] - vh[n as usize]) / p.v_width).exp());
            input[m as usize] += w * (act - rest[n as usize]);
        }
        let a = 1.0 - (-gdt / (self.wp.muscle_tau_ms * self.glide.map_or(1.0, |g| g.muscle_slow))).exp();
        for (m, u) in self.muscle.iter_mut().zip(input) {
            *m += (u - *m) * a;
        }
        if self.sine_bypass {
            let t = self.sim_ms as f32 / 1000.0;
            for k in 0..NSEG {
                self.drive[k] = 6.0 * (std::f32::consts::TAU * (0.6 * t - self.sine_dir * 1.5 * k as f32 / NSEG as f32)).sin();
            }
        } else {
            // steering only makes sense nose first, so it fades out while the circuit is flipped
            let mut steer = (self.thermal_state().2 + self.food_bias()) * (1.0 - self.flip);
            let (mut cast, mut amp, mut cut) = (0.0, 1.0, self.shortcuts.feed_slow * self.feed_slow);
            if self.decide.is_some() {
                self.decide_update(bdt, steer);
                let d = self.decide.as_ref().unwrap();
                steer = d.neck;
                (cast, amp, cut) = (d.cast, d.amp, self.shortcuts.feed_slow * DECIDE_FEED_CUT * d.settled);
            }
            // Neighbouring body-wall muscles are gap-junction coupled, so their activation is
            // spatially smoothed ([1 2 1] / 4, renormalised at the ends). This also closes the
            // stiff patch where the head and body motor neurons hand over.
            let mut diff = [0.0f32; NSEG];
            for k in 0..NSEG {
                diff[k] = self.muscle[2 * k] - self.muscle[2 * k + 1];
            }
            let mut smooth = [0.0f32; NSEG];
            for k in 0..NSEG {
                let (lo, hi) = (k.saturating_sub(1), (k + 1).min(NSEG - 1));
                let (mut acc, mut wsum) = (2.0 * diff[k], 2.0);
                if lo != k {
                    acc += diff[lo];
                    wsum += 1.0;
                }
                if hi != k {
                    acc += diff[hi];
                    wsum += 1.0;
                }
                smooth[k] = acc / wsum;
            }
            for _ in 0..self.glide.map_or(0, |g| g.spread) {
                let s = smooth;
                for k in 0..NSEG {
                    smooth[k] = 0.25 * (s[k.saturating_sub(1)] + 2.0 * s[k] + s[(k + 1).min(NSEG - 1)]);
                }
            }
            // a running mean over the whole history up to ADAPT_MAX_MS: calibrates quickly at the start,
            // then is slow enough that seconds-long steering bends (chemotaxis, thermotaxis) survive
            let tau = (self.sim_ms as f32).clamp(ADAPT_MIN_MS, ADAPT_MAX_MS);
            let ka = 1.0 - (-gdt / tau).exp();
            for k in 0..NSEG {
                self.drive_base[k] += (smooth[k] - self.drive_base[k]) * ka;
                smooth[k] -= self.drive_base[k];
            }
            if self.shortcuts.mirror > 0.0 || self.flip > 0.0 {
                let ava_on = self.groups.ava.iter().map(|&i| self.net.v[i] - self.net.vh()[i]).sum::<f32>() > 0.0;
                let want = if ava_on { self.shortcuts.mirror } else { 0.0 };
                self.flip += (want - self.flip) * (1.0 - (-bdt / MIRROR_MS).exp());
                smooth = mirrored(&smooth, self.flip);
            }
            let x_ref = smooth[HEAD_REF];
            let rate = (x_ref - self.ref_prev) / (gdt * 1e-3);
            self.ref_prev = x_ref;
            self.ref_rate += (rate - self.ref_rate) * (1.0 - (-gdt / self.glide.map_or(40.0, |g| g.head_ms)).exp());
            // the wave runs tail to head while reversing, so the head then lags instead of leads
            let want = if self.reversing { -1.0 } else { 1.0 };
            self.wave_dir += (want - self.wave_dir) * (1.0 - (-bdt / 300.0).exp());
            for k in 0..HEAD_REF {
                let phi = self.wave_dir * self.shortcuts.head_dir * (HEAD_REF - k) as f32 * self.glide.map_or(PHASE_PER_SEG, |g| std::f32::consts::TAU / (24.0 * g.head_len));
                smooth[k] += self.glide.map_or(self.shortcuts.head_wave, |g| g.head_wave) * (x_ref * phi.cos() + self.ref_rate / GAIT_OMEGA * phi.sin());
            }
            for k in 0..NSEG {
                let boost = 1.0 + HEAD_BOOST * (-(k as f32) / HEAD_BOOST_SEGMENTS).exp();
                self.drive[k] = self.wp.muscle_gain * self.glide.map_or(1.0, |g| g.gain * (1.0 + g.tail * k as f32 / (NSEG - 1) as f32)) * (1.0 - cut) * amp * boost * smooth[k]
                    + cast * (-(k as f32) / HEAD_CAST_DECAY_SEG).exp()
                    + self.shortcuts.trim
                    + steer * (-(k as f32) / THERMO_STEER_DECAY_SEG).exp();
            }
        }
        match self.glide {
            Some(g) => self.body.step_loaded(bdt, &self.drive, g.load_ms),
            None => self.body.step(bdt, &self.drive),
        }

        // Timers and chemosensation.
        self.poke_head_ms = (self.poke_head_ms - bdt).max(0.0);
        self.poke_tail_ms = (self.poke_tail_ms - bdt).max(0.0);
        for t in self.stim_ms.iter_mut() {
            *t = (*t - bdt).max(0.0);
        }
        if self.food.is_some() {
            let c = self.concentration();
            let rate = (c - self.c_prev) / (bdt * 1e-3);
            self.c_prev = c;
            let k = 1.0 - (-bdt / 300.0).exp();
            self.chemo_rate += (rate - self.chemo_rate) * k;
        }
        let c_now = self.concentration();
        self.c_fast += (c_now - self.c_fast) * (1.0 - (-bdt * 1e-3 / CHEMO_FAST_S).exp());
        self.c_slow += (c_now - self.c_slow) * (1.0 - (-bdt * 1e-3 / CHEMO_SLOW_S).exp());
        // Feeding: pump faster inside the lawn core and eat it away while the worm stays there.
        let in_lawn = self.food.map_or(false, |(fx, fy)| {
            let h = self.body.head();
            (h.0 - fx).hypot(h.1 - fy) < FOOD_EAT_RADIUS
        });
        self.eating = in_lawn && !self.reversing;
        self.feed_slow += (if in_lawn { 1.0 } else { 0.0 } - self.feed_slow) * (1.0 - (-bdt / 250.0).exp());
        let want_hz = if in_lawn { PUMP_ON_HZ } else { PUMP_OFF_HZ };
        self.pump_hz += (want_hz - self.pump_hz) * (1.0 - (-bdt / 500.0).exp());
        self.pump_phase = (self.pump_phase + self.pump_hz * bdt * 1e-3).fract();
        if self.eating {
            self.food_left -= bdt * 1e-3 / FOOD_EAT_SECONDS;
            if self.food_left <= 0.0 {
                self.food_left = 0.0;
                self.food = None;
                self.c_prev = 0.0;
                self.chemo_rate = 0.0;
            }
        }
        self.refresh_inputs();
        self.metrics.push(self.sim_ms, &self.body.curvature(), self.body.center(), self.body.head());

        let c = self.body.center();
        self.path_len += (c.0 - self.last_center.0).hypot(c.1 - self.last_center.1);
        self.last_center = c;
        // speed_bl_s() scans the whole window, so evaluate it at 20 Hz of sim time, not every body step.
        if self.sim_ms >= self.rev_check_ms && self.sim_ms >= REVERSAL_WARMUP_MS {
            self.rev_check_ms = self.sim_ms + 50.0;
            let spd = self.metrics.speed_bl_s();
            if !self.reversing && spd < REVERSE_ENTER_BL_S {
                self.reversing = true;
                self.reversals += 1;
            } else if self.reversing && spd > REVERSE_EXIT_BL_S {
                self.reversing = false;
            }
        }
    }

    /// The 21-float live metrics vector (layout fixed by the wasm contract; see `web/metrics.js`).
    pub fn metrics_vector(&self) -> [f32; METRIC_COUNT] {
        let v = &self.net.v;
        let mean = |ix: &[usize]| if ix.is_empty() { 0.0 } else { ix.iter().map(|&i| v[i]).sum::<f32>() / ix.len() as f32 };
        let len = self.body.length();
        let curv = self.body.curvature();
        let pair = |ix: [usize; 2]| 0.5 * (v[ix[0]] + v[ix[1]]);
        let (mut dor, mut ven) = (0.0, 0.0);
        for k in 0..NSEG {
            dor += self.muscle[2 * k];
            ven += self.muscle[2 * k + 1];
        }
        [
            self.metrics.gait_hz(),
            self.metrics.speed_bl_s(),
            self.metrics.wavelength_bl(),
            self.metrics.wave_dir(),
            self.metrics.heading_rad(),
            if self.reversing { 1.0 } else { 0.0 },
            self.reversals as f32,
            curv.iter().fold(0.0f32, |a, b| a.max(b.abs())),
            len,
            self.path_len / len.max(1e-6),
            match self.food {
                None => -1.0,
                Some((fx, fy)) => {
                    let h = self.body.head();
                    (h.0 - fx).hypot(h.1 - fy) / len.max(1e-6)
                }
            },
            v.iter().sum::<f32>() / v.len() as f32,
            v.iter().fold(f32::NEG_INFINITY, |a, &b| a.max(b)),
            v.iter().zip(self.net.vh()).filter(|(x, h)| x > h).count() as f32,
            pair(self.groups.ava),
            pair(self.groups.avb),
            dor / NSEG as f32,
            ven / NSEG as f32,
            mean(&self.groups.sensory),
            mean(&self.groups.inter),
            mean(&self.groups.motor),
        ]
    }
}
