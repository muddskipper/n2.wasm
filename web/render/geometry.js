// Pure geometry for the worm mesh (no DOM, no GL): Node-testable.

/** Floats per strip vertex: clipX, clipY, u (head 0 -> tail 1), v (-1..1 across), worldX, worldY. */
export const STRIP_STRIDE = 6;

const MAX_HALF_WIDTH = 0.04; // body lengths; a real worm is ~80 um wide and ~1 mm long

/** Half width (in body lengths) at fractional position u along the body, head = 0. */
const smooth01 = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

export function wormHalfWidth(u) {
  if (u <= 0 || u >= 1) return 0;
  // blunt nose that opens into a slim pharyngeal region, full width through the mid-body, and a
  // long tapering whip tail (the tail is about a fifth of the body, as in the real animal)
  const cap = u < 0.03 ? Math.sqrt(Math.max(0, 1 - (1 - u / 0.03) ** 2)) : 1;
  const head = 0.52 + 0.48 * smooth01((u - 0.03) / 0.30);
  const taper = u > 0.62 ? Math.max(0, (1 - u) / 0.38) ** 1.05 : 1;
  const body = 0.80 + 0.20 * Math.sin(Math.PI * u);
  return MAX_HALF_WIDTH * cap * head * taper * body;
}

/**
 * Centreline through the body: the 24 segment midpoints plus a virtual point half a segment beyond
 * each end (so the strip reaches the true head and tail tips, and the end curvature carries on
 * through the head and tail instead of stopping at the last midpoint). Catmull-Rom with `sub`
 * samples per interval; `body` = x[24] then y[24]. Returns interleaved x,y, length (25*sub + 1) * 2.
 */
export function centerline(body, sub) {
  const N = 24, M = N + 2;
  const mid = (i, c) => body[c * N + i];
  // end extrapolation x(+1/2) = x0 + d/2 + 3c/8 with d the end difference and c the second difference
  const tip = (e, dir, c) => {
    const i0 = dir < 0 ? 0 : N - 1, i1 = i0 - dir, i2 = i0 - 2 * dir;
    const d = mid(i0, c) - mid(i1, c), cc = mid(i0, c) - 2 * mid(i1, c) + mid(i2, c);
    return mid(i0, c) + 0.5 * d + 0.375 * cc;
  };
  const ctrl = new Float64Array(M * 2);
  for (let c = 0; c < 2; c++) {
    ctrl[c] = tip(0, -1, c);
    for (let i = 0; i < N; i++) ctrl[(i + 1) * 2 + c] = mid(i, c);
    ctrl[(M - 1) * 2 + c] = tip(1, 1, c);
  }
  const P = (i, c) => ctrl[Math.min(M - 1, Math.max(0, i)) * 2 + c];
  const out = new Float32Array(((M - 1) * sub + 1) * 2);
  let o = 0;
  for (let i = 0; i < M - 1; i++) {
    for (let j = 0; j < sub; j++) {
      const t = j / sub, t2 = t * t, t3 = t2 * t;
      for (let c = 0; c < 2; c++) {
        const p0 = P(i - 1, c), p1 = P(i, c), p2 = P(i + 1, c), p3 = P(i + 2, c);
        out[o++] = 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
      }
    }
  }
  out[o++] = P(M - 1, 0);
  out[o++] = P(M - 1, 1);
  return out;
}

/**
 * Secondary motion of the nose: the real head probes side to side faster and finer than the body
 * wave, which the 24-link physics cannot show. A sideways offset (body lengths) at fractional
 * position u (head = 0) and time t seconds: two incommensurate sines under a head-only envelope,
 * bounded by 0.016 BL.
 */
export function headWiggle(u, t) {
  const env = Math.exp(-((u / 0.11) ** 2));
  if (env < 1e-6) return 0;
  return env * (0.010 * Math.sin(2 * Math.PI * 1.35 * t - 9 * u) + 0.006 * Math.sin(2 * Math.PI * 2.3 * t - 14 * u));
}

/**
 * Triangle-strip vertices for the worm. `scale` is pixels per body length; clip space maps
 * world offsets from `cam` onto a W x H canvas (y flipped, as the page's world y points down).
 */
export function stripVertices(body, sub, scale, cam, W, H, time = 0) {
  const pts = centerline(body, sub);
  const n = pts.length / 2;
  const out = new Float32Array(n * 2 * STRIP_STRIDE);
  const kx = (scale * 2) / W, ky = (-scale * 2) / H;
  let o = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    let tx = pts[2 * b] - pts[2 * a], ty = pts[2 * b + 1] - pts[2 * a + 1];
    const tl = Math.hypot(tx, ty);
    if (tl > 1e-9) { tx /= tl; ty /= tl; } else { tx = -1; ty = 0; }
    const nx = -ty, ny = tx;
    const u = i / (n - 1);
    const hw = wormHalfWidth(u);
    const wig = headWiggle(u, time);
    for (const s of [-1, 1]) {
      const wx = pts[2 * i] + nx * (hw * s + wig), wy = pts[2 * i + 1] + ny * (hw * s + wig);
      out[o++] = (wx - cam.x) * kx;
      out[o++] = (wy - cam.y) * ky;
      out[o++] = u;
      out[o++] = s;
      out[o++] = wx;
      out[o++] = wy;
    }
  }
  return out;
}
