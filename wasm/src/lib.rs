//! C-ABI exports for the browser. No wasm-bindgen: JS reads results straight out of linear
//! memory through the pointers below. All output buffers are fixed-size statics that never move
//! or grow, so the views JS builds over them stay valid (JS still re-creates them each frame,
//! because the heap itself may grow while `init` allocates the network).

use celegan_core::body::NSEG;
use celegan_core::connectome::N_NEURONS;
use celegan_core::world::{Site, World, METRIC_COUNT};
use std::cell::UnsafeCell;

struct Out {
    v: [f32; N_NEURONS],
    body: [f32; 2 * NSEG],
    curv: [f32; NSEG],
    metrics: [f32; METRIC_COUNT],
    muscle: [f32; 2 * NSEG],
    /// food_left, eating (0/1), pump phase (cycles), pump Hz
    aux: [f32; 4],
    /// activation of every neuron, 0..1 (how open its synapses are)
    act: [f32; N_NEURONS],
}

struct State {
    world: World,
    dt_ms: f32,
    steps_done: f64,
}

/// Single-threaded wasm: the cell is only ever touched from the one worker thread.
struct Global<T>(UnsafeCell<T>);
unsafe impl<T> Sync for Global<T> {}

static OUT: Global<Out> = Global(UnsafeCell::new(Out {
    v: [0.0; N_NEURONS],
    body: [0.0; 2 * NSEG],
    curv: [0.0; NSEG],
    metrics: [0.0; METRIC_COUNT],
    muscle: [0.0; 2 * NSEG],
    aux: [0.0; 4],
    act: [0.0; N_NEURONS],
}));
static STATE: Global<Option<State>> = Global(UnsafeCell::new(None));

/// Parameter ids of the live-tuning contract (`web/metrics.js` PARAM_RANGES order).
const PARAM_KEYS: [&str; 6] = ["muscle_gain", "proprio_gain", "noise_sigma", "gap_scale", "chem_scale", "muscle_tau_ms"];

fn state() -> Option<&'static mut State> {
    // SAFETY: single-threaded; exports are not re-entrant.
    unsafe { (*STATE.0.get()).as_mut() }
}

fn out() -> &'static mut Out {
    // SAFETY: as above.
    unsafe { &mut *OUT.0.get() }
}

fn publish(st: &State) {
    let o = out();
    o.v.copy_from_slice(st.world.v());
    let b = st.world.body();
    o.body[..NSEG].copy_from_slice(&b.x);
    o.body[NSEG..].copy_from_slice(&b.y);
    o.curv = b.curvature();
    o.metrics = st.world.metrics_vector();
    o.muscle = *st.world.muscle();
    let (phase, hz) = st.world.pump();
    o.aux = [st.world.food_left(), if st.world.eating() { 1.0 } else { 0.0 }, phase, hz];
    st.world.activation(&mut o.act);
}

#[no_mangle]
pub extern "C" fn init(seed: u32) {
    let st = State { world: World::new(seed as u64), dt_ms: 0.25, steps_done: 0.0 };
    publish(&st);
    // SAFETY: single-threaded.
    unsafe { *STATE.0.get() = Some(st) };
}

/// Advance about `sim_ms` of simulated time, at most `max_steps` neural steps. Returns steps run.
#[no_mangle]
pub extern "C" fn step_ms(sim_ms: f32, max_steps: u32) -> u32 {
    let Some(st) = state() else { return 0 };
    if !(sim_ms > 0.0) {
        return 0;
    }
    let n = ((sim_ms / st.dt_ms).round() as u32).min(max_steps);
    for _ in 0..n {
        st.world.step(st.dt_ms);
    }
    st.steps_done += n as f64;
    publish(st);
    n
}

#[no_mangle]
pub extern "C" fn v_ptr() -> *const f32 {
    out().v.as_ptr()
}
#[no_mangle]
pub extern "C" fn body_ptr() -> *const f32 {
    out().body.as_ptr()
}
#[no_mangle]
pub extern "C" fn curv_ptr() -> *const f32 {
    out().curv.as_ptr()
}
#[no_mangle]
pub extern "C" fn metrics_ptr() -> *const f32 {
    out().metrics.as_ptr()
}
#[no_mangle]
pub extern "C" fn muscle_ptr() -> *const f32 {
    out().muscle.as_ptr()
}
#[no_mangle]
pub extern "C" fn aux_ptr() -> *const f32 {
    out().aux.as_ptr()
}
#[no_mangle]
pub extern "C" fn act_ptr() -> *const f32 {
    out().act.as_ptr()
}

#[no_mangle]
pub extern "C" fn poke(site: u32) {
    if let Some(st) = state() {
        st.world.poke(if site == 0 { Site::Head } else { Site::Tail });
    }
}

/// Fire neuron `i`: a 400 ms current pulse.
#[no_mangle]
pub extern "C" fn stimulate(i: u32) {
    if let Some(st) = state() {
        if (i as usize) < N_NEURONS {
            st.world.stimulate(i as usize);
        }
    }
}

#[no_mangle]
pub extern "C" fn ablate(i: u32, on: u32) {
    if let Some(st) = state() {
        if (i as usize) < N_NEURONS {
            st.world.set_ablated(i as usize, on != 0);
        }
    }
}

#[no_mangle]
pub extern "C" fn set_food(x: f32, y: f32, on: u32) {
    if let Some(st) = state() {
        st.world.set_food(x, y, on != 0);
    }
}

/// Put a linear temperature field on the plate: T = t0 + gx x + gy y (degC, x/y in body lengths),
/// with cultivation temperature `tc`. `on` = 0 removes it.
#[no_mangle]
pub extern "C" fn set_thermal(on: u32, t0: f32, gx: f32, gy: f32, tc: f32) {
    if let Some(st) = state() {
        let ok = [t0, gx, gy, tc].iter().all(|v| v.is_finite());
        st.world.set_thermal((on != 0 && ok).then_some(celegan_core::world::Thermal { t0, gx, gy, tc }));
    }
}

#[no_mangle]
pub extern "C" fn set_noise(on: u32) {
    if let Some(st) = state() {
        st.world.set_noise(on != 0);
    }
}

/// Switch the slow behaviour layer on (1) or off (0, default: the plain crawl).
#[no_mangle]
pub extern "C" fn set_deciding(on: u32) {
    if let Some(st) = state() {
        st.world.set_deciding(on != 0);
    }
}

/// Smooth crawling fitted to real worms (1), or the launched crawl (0, default). Set it before the worm settles.
#[no_mangle]
pub extern "C" fn set_glide(on: u32) {
    if let Some(st) = state() {
        st.world.set_glide(on != 0);
    }
}

/// What the behaviour layer is doing: 0 run, 1 dwell, 2 look, 3 turn; -1 when it is off.
#[no_mangle]
pub extern "C" fn behaviour() -> i32 {
    state().and_then(|s| s.world.deciding()).map_or(-1, |d| d.state as i32)
}

#[no_mangle]
pub extern "C" fn pace() -> f32 {
    state().map_or(1.0, |s| s.world.pace())
}

/// Neural step in ms, clamped to the range the model is validated for.
#[no_mangle]
pub extern "C" fn set_dt(dt_ms: f32) {
    if let Some(st) = state() {
        if dt_ms.is_finite() {
            st.dt_ms = dt_ms.clamp(0.02, 0.5);
        }
    }
}

#[no_mangle]
pub extern "C" fn steps_done() -> f64 {
    state().map_or(0.0, |s| s.steps_done)
}

#[no_mangle]
pub extern "C" fn sim_ms() -> f64 {
    state().map_or(0.0, |s| s.world.sim_time_ms())
}

#[no_mangle]
pub extern "C" fn set_param(id: u32, value: f32) {
    let (Some(st), Some(key)) = (state(), PARAM_KEYS.get(id as usize)) else { return };
    if !value.is_finite() {
        return;
    }
    let mut wp = st.world.params();
    if wp.set(key, value) {
        st.world.set_params(&wp);
    }
}

#[no_mangle]
pub extern "C" fn get_param(id: u32) -> f32 {
    match (state(), PARAM_KEYS.get(id as usize)) {
        (Some(st), Some(key)) => st.world.params().get(key).unwrap_or(f32::NAN),
        _ => f32::NAN,
    }
}

/// Switch the neuron kernel between exact (0) and polynomial (1, default) exp/sigmoid.
#[no_mangle]
pub extern "C" fn set_fast_math(on: u32) {
    if let Some(st) = state() {
        st.world.set_fast_math(on != 0);
    }
}
