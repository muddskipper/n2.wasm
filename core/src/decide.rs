//! Slow behaviour layer above the crawl: when to run, linger, pause, look around and turn. Off by default.
//!
//! Hand-set, not wiring. It reads simulated neurons (the smell cells ASEL/ASER, the temperature cell AFD) and acts
//! through one (AVB: it injects current there, and the crawl's pace follows AVB's voltage). Timing, head casts and
//! turns are drawn from a seeded random generator, so the same seed gives the same worm.
//!
//! What it imitates, from the abstracts of: Flavell et al. 2013 (long-lasting roaming and dwelling states); Gray et
//! al. 2005 (turns at irregular intervals, local search after food is gone); Ohkubo et al. 2010 (curving within runs
//! has a long-tailed distribution, modelled with multiplicative noise); Li et al. 2026 (fast head casts on top of the
//! slow body bend, biasing direction). The numbers below were set by eye. States last seconds here so that a visitor
//! can see them.

use crate::neurons::Rng;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    /// Travel, at an uneven speed.
    Run,
    /// Slow local movement with frequent small turns.
    Dwell,
    /// Nearly still, head casting; ends in a turn or a new run.
    Look,
    /// A sharper turn, toward what it senses if there is anything to sense.
    Turn,
}

#[derive(Clone, Copy, Debug)]
pub struct Settings {
    /// Median (s) and log-spread of each state's duration.
    pub run_s: (f32, f32),
    pub dwell_s: (f32, f32),
    pub look_s: (f32, f32),
    pub turn_s: (f32, f32),
    /// Wanted pace (1 = the plain crawl) in each state.
    pub run_pace: f32,
    pub dwell_pace: f32,
    pub look_pace: f32,
    pub turn_pace: f32,
    pub food_pace: f32,
    pub edge_pace: f32,
    /// pA into AVB per unit of wanted pace above 1, and pA per second for each unit it is still off.
    pub avb_pa: (f32, f32),
    /// Head casts: size (1/BL) at full pace and the extra size when still.
    pub cast: (f32, f32),
    /// Neck bend (1/BL): slow drift during runs, and median and log-spread of sharp turns.
    pub drift: f32,
    /// Spread of the constant curve each run picks for itself (1/BL).
    pub curve: f32,
    pub turn: (f32, f32),
    /// Smell change (mV, ASEL against ASER) that counts as noticing something.
    pub notice_mv: f32,
}

impl Default for Settings {
    fn default() -> Settings {
        Settings {
            run_s: (9.0, 0.7), dwell_s: (6.0, 0.6), look_s: (1.6, 0.4), turn_s: (2.4, 0.4),
            run_pace: 1.15, dwell_pace: 0.45, look_pace: 0.06, turn_pace: 0.7, food_pace: 0.14, edge_pace: 0.4,
            avb_pa: (12.0, 25.0), cast: (2.0, 13.0), drift: 2.2, curve: 3.0, turn: (12.0, 0.35), notice_mv: 1.0,
        }
    }
}

/// What the layer is told each update.
#[derive(Clone, Copy, Debug, Default)]
pub struct Senses {
    /// Smell and temperature signals read from the sensory neurons (mV from their own slow average, + = improving).
    pub smell: f32,
    pub warmth: f32,
    /// Neck bend (1/BL) that would steer toward what is sensed; 0 = nothing to steer by.
    pub steer: f32,
    /// Head on the lawn, and eating from its middle.
    pub on_food: bool,
    pub eating: bool,
    /// Actual pace, read back from AVB.
    pub pace: f32,
}

/// Smooth random number with a time constant: mean 0, standard deviation 1.
#[derive(Clone, Copy, Debug, Default)]
struct Drift(f32);
impl Drift {
    fn step(&mut self, dt: f32, tau: f32, rng: &mut Rng) -> f32 {
        let a = (-dt / tau).exp();
        self.0 = self.0 * a + (1.0 - a * a).sqrt() * rng.normal();
        self.0
    }
}

#[derive(Clone, Debug)]
pub struct Decider {
    pub set: Settings,
    pub state: State,
    left_s: f32,
    rng: Rng,
    was_on_food: bool,
    /// Seconds of local search left after food runs out.
    search_s: f32,
    /// Seconds before it can notice something again.
    calm_s: f32,
    speed: Drift,
    bend: Drift,
    wild: Drift,
    size: Drift,
    cast_goal: f32,
    cast_mid: f32,
    cast_left: f32,
    turn_goal: f32,
    turn_mid: f32,
    attend_goal: f32,
    run_pace: f32,
    run_curve: f32,
    avb_hold: f32,
    sensed: f32,
    wander: f32,
    attend: f32,
    /// Outputs: current into AVB (pA), neck bend from turns, drift and sensed steering (1/BL), head cast (1/BL), the
    /// size of the body wave, and how settled on food it is (0..1).
    pub avb: f32,
    pub neck: f32,
    pub cast: f32,
    pub amp: f32,
    pub settled: f32,
}

fn ease(x: &mut f32, goal: f32, dt: f32, tau: f32) {
    *x += (goal - *x) * (1.0 - (-dt / tau).exp());
}

impl Decider {
    pub fn new(seed: u64) -> Decider {
        Decider {
            set: Settings::default(), state: State::Run, left_s: 12.0, rng: Rng::new(seed ^ 0xDEC1_DE00), was_on_food: false,
            search_s: 0.0, calm_s: 0.0, speed: Drift(0.0), bend: Drift(0.0), wild: Drift(0.0), size: Drift(0.0),
            cast_goal: 0.0, cast_mid: 0.0, cast_left: 0.0, turn_goal: 0.0, turn_mid: 0.0, attend_goal: 0.4, run_pace: 1.0, run_curve: 0.0, avb_hold: 0.0, wander: 0.0,
            avb: 0.0, neck: 0.0, cast: 0.0, attend: 0.4, amp: 1.0, settled: 0.0, sensed: 0.0,
        }
    }

    fn spread(&mut self, (median, s): (f32, f32)) -> f32 {
        median * (s * self.rng.normal()).clamp(-2.0, 2.2).exp()
    }

    fn enter(&mut self, to: State, now: &Senses) {
        self.state = to;
        let s = self.set;
        let sensing = now.steer.abs() > 2.0;
        self.turn_goal = 0.0;
        match to {
            State::Run => {
                self.left_s = self.spread(s.run_s).min(24.0);
                self.run_pace = s.run_pace * (0.15 * self.rng.normal()).exp();
                self.run_curve = s.curve * self.rng.normal();
                self.attend_goal = 0.8;
            }
            State::Dwell => {
                self.left_s = self.spread(s.dwell_s);
                self.attend_goal = 0.8;
            }
            State::Look => {
                self.left_s = self.spread(s.look_s);
                self.attend_goal = 0.2;
            }
            State::Turn => {
                self.left_s = self.spread(s.turn_s);
                self.attend_goal = 1.4;
                if !sensing {
                    let side = if self.rng.uniform() < 0.5 { -1.0 } else { 1.0 };
                    self.turn_goal = side * self.spread(s.turn).min(16.0);
                }
            }
        }
    }

    /// Advance by `dt` seconds.
    pub fn step(&mut self, dt: f32, now: Senses) {
        let s = self.set;
        self.calm_s -= dt;
        self.search_s -= dt;
        if self.was_on_food && !now.on_food {
            self.search_s = 15.0;
        }

        // Things getting worse shorten a run, things getting better lengthen it.
        let feel = ((now.smell + now.warmth) / s.notice_mv).clamp(-1.5, 1.5);
        let hurry = match self.state {
            State::Run => (-0.8 * feel).exp() * if self.search_s > 0.0 { 2.0 } else { 1.0 },
            _ => 1.0,
        };
        self.left_s -= dt * hurry;
        let noticed = now.smell.abs() > s.notice_mv && self.calm_s < 0.0 && !now.on_food;
        if self.was_on_food && !now.on_food && now.steer != 0.0 {
            self.enter(State::Turn, &now); // walked off food that is still there: turn back
        } else if noticed && matches!(self.state, State::Run | State::Dwell) {
            self.calm_s = 12.0;
            self.enter(State::Look, &now);
        } else if self.left_s <= 0.0 {
            let u = self.rng.uniform();
            let to = match self.state {
                State::Run if u < 0.35 => State::Dwell,
                State::Run if u < 0.75 => State::Look,
                State::Run => State::Turn,
                State::Dwell if u < 0.45 => State::Look,
                State::Dwell => State::Run,
                State::Look if u < 0.7 || now.steer.abs() > 4.0 => State::Turn,
                State::Look => State::Run,
                State::Turn if u < 0.25 => State::Dwell,
                State::Turn => State::Run,
            };
            self.enter(to, &now);
        }

        self.was_on_food = now.on_food;

        // Pace: ask AVB for it, and keep adjusting until AVB gives it.
        let uneven = (0.22 * self.speed.step(dt, 2.5, &mut self.rng)).exp();
        let mut want = match self.state {
            State::Run => self.run_pace,
            State::Dwell => s.dwell_pace,
            State::Look => s.look_pace,
            State::Turn => s.turn_pace,
        } * uneven;
        if now.on_food {
            want = want.min(uneven * if now.eating { s.food_pace } else { s.edge_pace });
            self.attend_goal = 1.0;
        }
        self.avb_hold = (self.avb_hold + s.avb_pa.1 * (want - now.pace) * dt).clamp(-45.0, 10.0);
        ease(&mut self.avb, s.avb_pa.0 * (want - 1.0) + self.avb_hold, dt, 0.25);

        // Head casts: irregular sweeps to a new side every few tenths of a second, larger when it is slow.
        self.cast_left -= dt;
        if self.cast_left <= 0.0 {
            self.cast_left = self.spread((0.65, 0.45));
            let other = if self.rng.uniform() < 0.75 { -self.cast_goal.signum() } else { self.cast_goal.signum() };
            self.cast_goal = other * self.rng.uniform().sqrt();
        }
        let size = s.cast.0 + s.cast.1 * (1.0 - now.pace).clamp(0.0, 1.0);
        ease(&mut self.cast_mid, self.cast_goal * size, dt, 0.19);
        ease(&mut self.cast, self.cast_mid, dt, 0.19);

        // Gentle curves with an occasional strong one (multiplicative noise), plus the sharp turns.
        let wild = (0.6 * self.wild.step(dt, 6.0, &mut self.rng)).exp();
        let drift = (s.drift * wild * self.bend.step(dt, 3.0, &mut self.rng)).clamp(-9.0, 9.0);
        // Something to steer by quiets the wandering.
        if self.rng.uniform() < dt / 8.0 {
            self.run_curve = s.curve * self.rng.normal(); // long runs change their curve now and then
        }
        let wander = (self.run_curve + drift) / (1.0 + now.steer.abs() / 3.0);
        ease(&mut self.turn_mid, self.turn_goal + wander, dt, 0.3);
        let mid = self.turn_mid;
        ease(&mut self.wander, mid, dt, 0.3);
        // Just after losing food that is still there, it keeps searching back toward it.
        let goal = if self.search_s > 0.0 && now.steer != 0.0 && self.state != State::Look { 1.5 } else { self.attend_goal };
        ease(&mut self.attend, goal, dt, 0.4);
        ease(&mut self.sensed, now.steer, dt, 0.3);
        // A slow worm that bends hard only curls up, so the limit follows the pace.
        let most = 9.0 + 9.0 * now.pace.min(1.0);
        self.neck = (self.wander + self.attend * self.sensed).clamp(-most, most);
        ease(&mut self.settled, if now.eating { 1.0 } else { 0.0 }, dt, 1.2);
        self.amp = (0.12 * self.size.step(dt, 4.0, &mut self.rng)).exp();
    }
}
