//! 2D worm body: 24 rigid links, overdamped, anisotropic viscous drag
//! (resistive force theory).
//!
//! State is the joint angles plus a rigid pose (head-link midpoint `c0` and
//! orientation `theta0`), so total length is conserved exactly. Muscles set a
//! target curvature per segment; joint angles relax toward it. Each step the
//! rigid velocity (translation V and rotation w about `c0`) is solved from the
//! 3x3 force/torque balance (no inertia: net force and torque are zero).
//!
//! Conventions: segment/link 0 is the head. Link orientation `theta_k` points
//! from the head toward the tail (so a body with its head at +x has
//! theta0 = pi). Positive curvature bends counter-clockwise going head->tail.
//! Lengths are in body lengths (straight body = 1.0).

pub const NSEG: usize = 24;
const NJ: usize = NSEG - 1;
const L: f64 = 1.0 / NSEG as f64;
/// Tangential and normal drag coefficients; only the ratio matters when overdamped.
/// Normal/tangential about 40 on agar.
const KT: f64 = 1.0;
const KN: f64 = 40.0;
/// Largest joint angle (rad), about 9.6 body-length^-1 of curvature. Also keeps the
/// midpoint polyline (what `length()` measures) within ~2% of the true length,
/// since it cuts corners by cos(phi/2) at each joint.
const PHI_MAX: f64 = 0.4;
/// Visco-elastic time constant for joint angle to reach the muscle target.
const TAU_BEND_MS: f64 = 30.0;

#[derive(Clone, Debug)]
pub struct Body {
    /// Segment (link) midpoints in body-length units, head first.
    pub x: [f32; NSEG],
    pub y: [f32; NSEG],
    c0: [f64; 2],
    theta0: f64,
    phi: [f64; NJ],
    cx: [f64; NSEG],
    cy: [f64; NSEG],
    th: [f64; NSEG],
}

impl Default for Body {
    fn default() -> Self {
        Body::new()
    }
}

impl Body {
    /// Straight body centered on the origin, head at +x.
    pub fn new() -> Body {
        let mut b = Body {
            x: [0.0; NSEG],
            y: [0.0; NSEG],
            c0: [0.5 - L / 2.0, 0.0],
            theta0: std::f64::consts::PI,
            phi: [0.0; NJ],
            cx: [0.0; NSEG],
            cy: [0.0; NSEG],
            th: [0.0; NSEG],
        };
        b.rebuild();
        b
    }

    fn rebuild(&mut self) {
        let mut th = self.theta0;
        self.th[0] = th;
        self.cx[0] = self.c0[0];
        self.cy[0] = self.c0[1];
        for k in 1..NSEG {
            let (u0x, u0y) = (self.th[k - 1].cos(), self.th[k - 1].sin());
            th += self.phi[k - 1];
            self.th[k] = th;
            let (u1x, u1y) = (th.cos(), th.sin());
            self.cx[k] = self.cx[k - 1] + 0.5 * L * (u0x + u1x);
            self.cy[k] = self.cy[k - 1] + 0.5 * L * (u0y + u1y);
        }
        for k in 0..NSEG {
            self.x[k] = self.cx[k] as f32;
            self.y[k] = self.cy[k] as f32;
        }
    }

    /// Advance by `dt_ms`. `drive[k]` is the signed target curvature of segment k
    /// (1/body-length), already low-passed by the caller.
    pub fn step(&mut self, dt_ms: f32, drive: &[f32; NSEG]) {
        let dt = dt_ms as f64;
        let a = (-dt / TAU_BEND_MS).exp();
        let mut phi_new = [0.0f64; NJ];
        let mut phidot = [0.0f64; NJ];
        for j in 0..NJ {
            let kappa = 0.5 * (drive[j] as f64 + drive[j + 1] as f64);
            let target = PHI_MAX * (kappa * L / PHI_MAX).tanh();
            phi_new[j] = target + (self.phi[j] - target) * a;
            phidot[j] = (phi_new[j] - self.phi[j]) / (dt * 1e-3);
        }

        // Shape velocities with the rigid motion held at zero, and 3x3 balance.
        let mut a_m = [[0.0f64; 3]; 3];
        let mut b_v = [0.0f64; 3];
        let (mut sx, mut sy) = (0.0f64, 0.0f64);
        let mut psi = 0.0f64; // angular rate of link k from joint rates
        let rot = KN * L * L * L / 12.0;
        let (x0, y0) = (self.cx[0], self.cy[0]);
        for k in 0..NSEG {
            let (ux, uy) = (self.th[k].cos(), self.th[k].sin());
            if k > 0 {
                let (pux, puy) = (self.th[k - 1].cos(), self.th[k - 1].sin());
                let psi_prev = psi;
                psi += phidot[k - 1];
                // d/dt of c_k - c_{k-1} = (L/2)(psi_prev u_{k-1}^perp + psi u_k^perp)
                sx += 0.5 * L * (-psi_prev * puy - psi * uy);
                sy += 0.5 * L * (psi_prev * pux + psi * ux);
            }
            let (jx, jy) = (-(self.cy[k] - y0), self.cx[k] - x0);
            // D = L (KT t t^T + KN n n^T), t = (ux, uy), n = (-uy, ux)
            let d11 = L * (KT * ux * ux + KN * uy * uy);
            let d12 = L * (KT - KN) * ux * uy;
            let d22 = L * (KT * uy * uy + KN * ux * ux);
            let e1 = d11 * jx + d12 * jy;
            let e2 = d12 * jx + d22 * jy;
            a_m[0][0] += d11;
            a_m[0][1] += d12;
            a_m[0][2] += e1;
            a_m[1][0] += d12;
            a_m[1][1] += d22;
            a_m[1][2] += e2;
            a_m[2][0] += jx * d11 + jy * d12;
            a_m[2][1] += jx * d12 + jy * d22;
            a_m[2][2] += jx * e1 + jy * e2 + rot;
            let f1 = d11 * sx + d12 * sy;
            let f2 = d12 * sx + d22 * sy;
            b_v[0] -= f1;
            b_v[1] -= f2;
            b_v[2] -= jx * f1 + jy * f2 + rot * psi;
        }
        let q = solve3(a_m, b_v);

        self.c0[0] += q[0] * dt * 1e-3;
        self.c0[1] += q[1] * dt * 1e-3;
        self.theta0 += q[2] * dt * 1e-3;
        self.phi = phi_new;
        self.rebuild();
    }

    /// Per-segment curvature (1/body-length), positive counter-clockwise head->tail.
    pub fn curvature(&self) -> [f32; NSEG] {
        let kj = |j: usize| (self.phi[j] / L) as f32;
        let mut c = [0.0f32; NSEG];
        for (k, v) in c.iter_mut().enumerate() {
            *v = if k == 0 {
                kj(0)
            } else if k == NSEG - 1 {
                kj(NJ - 1)
            } else {
                0.5 * (kj(k - 1) + kj(k))
            };
        }
        c
    }

    /// Tip of the head.
    pub fn head(&self) -> (f32, f32) {
        (
            (self.cx[0] - 0.5 * L * self.th[0].cos()) as f32,
            (self.cy[0] - 0.5 * L * self.th[0].sin()) as f32,
        )
    }

    /// Mean of the segment midpoints.
    pub fn center(&self) -> (f32, f32) {
        let n = NSEG as f64;
        (
            (self.cx.iter().sum::<f64>() / n) as f32,
            (self.cy.iter().sum::<f64>() / n) as f32,
        )
    }

    /// Centerline length; a straight body is 1.0.
    pub fn length(&self) -> f32 {
        let mut s = L;
        for k in 1..NSEG {
            s += (self.cx[k] - self.cx[k - 1]).hypot(self.cy[k] - self.cy[k - 1]);
        }
        s as f32
    }
}

impl Body {
    /// Like `step`, but the muscles have to bend the body against the drag of the agar instead of setting its bend
    /// directly: an elastic body (stiffness B) with the same internal damping, pushed sideways through the same
    /// drag. `load_ms` is how long a bend with the crawl's wavelength (0.65) takes to follow the muscles, which
    /// sets B. Sudden muscle changes then turn into smooth bends. Implicit in time, so any step is stable.
    pub fn step_loaded(&mut self, dt_ms: f32, drive: &[f32; NSEG], load_ms: f32) {
        const D: usize = NJ + 3; // V, w, then the joint rates
        let dt = dt_ms as f64 * 1e-3;
        let q = std::f64::consts::TAU / 0.65;
        let b = KN / (load_ms.max(1.0) as f64 * 1e-3 * q.powi(4)) / L; // stiffness of one joint
        let mut m = [[0.0f64; D]; D];
        let mut f = [0.0f64; D];
        // columns: how each unknown moves link k along (t) and across (n) itself, and turns it
        let mut joint = [[0.0f64; 2]; NJ];
        for j in 0..NJ {
            joint[j] = [self.cx[j] + 0.5 * L * self.th[j].cos(), self.cy[j] + 0.5 * L * self.th[j].sin()];
        }
        for k in 0..NSEG {
            let (ux, uy) = (self.th[k].cos(), self.th[k].sin());
            let n = 3 + k;
            let (mut t, mut nn, mut r) = ([0.0f64; D], [0.0f64; D], [0.0f64; D]);
            (t[0], nn[0]) = (ux, -uy);
            (t[1], nn[1]) = (uy, ux);
            let mut turn = |i: usize, px: f64, py: f64| {
                let (jx, jy) = (-(self.cy[k] - py), self.cx[k] - px);
                t[i] = ux * jx + uy * jy;
                nn[i] = -uy * jx + ux * jy;
                r[i] = 1.0;
            };
            turn(2, self.cx[0], self.cy[0]);
            for j in 0..k {
                turn(3 + j, joint[j][0], joint[j][1]);
            }
            for i in 0..n {
                let (a, c, e) = (L * KT * t[i], L * KN * nn[i], KN * L * L * L / 12.0 * r[i]);
                for j in i..n {
                    m[i][j] += a * t[j] + c * nn[j] + e * r[j];
                }
            }
        }
        let inner = b * TAU_BEND_MS * 1e-3;
        for j in 0..NJ {
            let kappa = 0.5 * (drive[j] as f64 + drive[j + 1] as f64);
            let target = PHI_MAX * (kappa * L / PHI_MAX).tanh();
            m[3 + j][3 + j] += inner + b * dt;
            f[3 + j] = b * (target - self.phi[j]);
        }
        // symmetric positive definite: LDL^T in the upper triangle
        for i in 0..D {
            let p = m[i][i];
            for r in i + 1..D {
                let g = m[i][r] / p;
                if g != 0.0 {
                    for c in r..D {
                        m[r][c] -= g * m[i][c];
                    }
                    f[r] -= g * f[i];
                }
            }
        }
        let mut v = [0.0f64; D];
        for i in (0..D).rev() {
            let mut s = f[i];
            for c in i + 1..D {
                s -= m[i][c] * v[c];
            }
            v[i] = s / m[i][i];
        }
        self.c0[0] += v[0] * dt;
        self.c0[1] += v[1] * dt;
        self.theta0 += v[2] * dt;
        for j in 0..NJ {
            self.phi[j] += v[3 + j] * dt;
        }
        self.rebuild();
    }
}

/// Solve the symmetric positive-definite 3x3 system by Gaussian elimination.
fn solve3(mut a: [[f64; 3]; 3], mut b: [f64; 3]) -> [f64; 3] {
    for i in 0..3 {
        let mut p = i;
        for r in i + 1..3 {
            if a[r][i].abs() > a[p][i].abs() {
                p = r;
            }
        }
        a.swap(i, p);
        b.swap(i, p);
        let piv = a[i][i];
        for r in i + 1..3 {
            let f = a[r][i] / piv;
            for c in i..3 {
                a[r][c] -= f * a[i][c];
            }
            b[r] -= f * b[i];
        }
    }
    let mut x = [0.0; 3];
    for i in (0..3).rev() {
        let mut s = b[i];
        for c in i + 1..3 {
            s -= a[i][c] * x[c];
        }
        x[i] = s / a[i][i];
    }
    x
}
