// Pure helpers (no DOM): importable from the page, the worker and Node tests.

/**
 * How many neural steps to run for one frame.
 * `wallMs` is the wall-clock gap since the last frame, `timescale` the requested
 * speed (1 = real time), `dtMs` the neural step, `maxWallBudgetMs` how long the
 * worker may spend computing, and `stepsPerSecEstimate` the measured throughput.
 * The cap stops a backgrounded or slow tab from spiralling into catch-up.
 */
export function pickSteps(wallMs, timescale, dtMs, maxWallBudgetMs, stepsPerSecEstimate) {
  if (!(wallMs > 0) || !(timescale > 0) || !(dtMs > 0)) return 0;
  const wanted = Math.round((wallMs * timescale) / dtMs);
  const cap = Math.max(1, Math.floor((maxWallBudgetMs / 1000) * stepsPerSecEstimate));
  return Math.min(wanted, cap);
}

/** Exponential camera follow (rate in 1/s). The lag behind a worm moving at v is v / rate. */
export function followCamera(cam, target, dtSec, rate) {
  const k = 1 - Math.exp(-Math.max(0, rate) * Math.max(0, dtSec));
  return { x: cam.x + (target.x - cam.x) * k, y: cam.y + (target.y - cam.y) * k };
}

/** Camera that stays on the worm. It learns the worm's velocity and moves with it, so it doesn't trail behind a steady crawl,
 *  and it still smooths out the small sway of each bend. `cam` carries its own memory (vx, vy, tx, ty). */
export function trackWorm(cam, target, dtSec, rate = 4, learn = 1.5) {
  const dt = Math.max(0, dtSec); if (!dt) return cam;
  if (cam.tx === undefined || Math.hypot(target.x - cam.x, target.y - cam.y) > 0.5) return { ...target, vx: 0, vy: 0, tx: target.x, ty: target.y };
  const m = 1 - Math.exp(-learn * dt), vx = cam.vx + ((target.x - cam.tx) / dt - cam.vx) * m, vy = cam.vy + ((target.y - cam.ty) / dt - cam.vy) * m;
  const next = followCamera({ x: cam.x + vx * dt, y: cam.y + vy * dt }, target, dt, rate);
  return { ...next, vx, vy, tx: target.x, ty: target.y };
}

/** Integer canvas backing size for a CSS size; dpr is clamped to [1, maxDpr]. */
export function fitCanvas(cssW, cssH, dpr, maxDpr = 2) {
  const d = Math.min(Math.max(Number.isFinite(dpr) ? dpr : 1, 1), maxDpr);
  const dim = (c) => (Number.isFinite(c) && c > 0 ? Math.max(1, Math.round(c * d)) : 1);
  return { w: dim(cssW), h: dim(cssH) };
}

/** Pixel -> world position. `viewScale` is pixels per world unit (body length). */
export function screenToWorld(px, py, cam, viewScale, canvasW, canvasH) {
  return { x: cam.x + (px - canvasW / 2) / viewScale, y: cam.y + (py - canvasH / 2) / viewScale };
}

export function formatHud(steps, wallSec, simSec) {
  const ok = wallSec > 0;
  return {
    stepsPerSec: (ok ? Math.round(steps / wallSec) : 0).toLocaleString('en-US'),
    timescale: `${(ok ? simSec / wallSec : 0).toFixed(1)}x`,
  };
}

/** Zoom limits for the microscope view (1 = the default field of view). */
export function clampZoom(z) {
  return Number.isFinite(z) ? Math.min(8, Math.max(0.5, z)) : 1;
}

/**
 * A 1-2-5 scale bar near `targetPx` wide. `pxPerMm` is screen pixels per millimetre
 * (the simulated adult is about 1 mm long, so 1 body length = 1 mm).
 */
export function niceScaleBar(pxPerMm, targetPx) {
  if (!(pxPerMm > 0)) return { mm: 0, px: 0, label: '' };
  let best = null;
  for (let e = -4; e <= 2; e++) {
    for (const m of [1, 2, 5]) {
      const mm = m * 10 ** e;
      const px = mm * pxPerMm;
      if (!best || Math.abs(px - targetPx) < Math.abs(best.px - targetPx)) best = { mm, px };
    }
  }
  const um = best.mm * 1000;
  const label = best.mm >= 1 ? `${+best.mm.toPrecision(3)} mm` : `${+um.toPrecision(3)} µm`;
  return { mm: best.mm, px: best.px, label };
}

/**
 * Horizontal disparity (in body lengths) of a point `height` body lengths above the plate, for
 * eye 0 (left) or 1 (right). The plate plane (height 0) has zero disparity.
 */
export function stereoShift(eye, height) {
  return (eye === 0 ? -1 : 1) * 0.3 * height + 0; // + 0 turns -0 into 0
}

/** Advance the simulation only while someone can see it and has not paused it. */
export const shouldRun = ({ userPaused, tabHidden, onScreen }) => !userPaused && !tabHidden && onScreen;

/** Speed of the body centre along the body axis, + toward the head. Lengths in body lengths, `secs` simulated. */
export function axialSpeed(prev, cur, head, secs) {
  const ux = head.x - cur.x, uy = head.y - cur.y;
  return ((cur.x - prev.x) * ux + (cur.y - prev.y) * uy) / (Math.hypot(ux, uy) || 1) / secs;
}

const BEHAVIOUR = [null, 'Lingering', 'Stopping to look around', 'Turning']; // decide.rs `State`; a run is described by its speed

export const describeMotion = (speed, eating, behaviour = -1) =>
  eating ? 'Eating' : BEHAVIOUR[behaviour] ? BEHAVIOUR[behaviour] : speed > 0.02 ? 'Crawling forward' : speed < -0.02 ? 'Backing up' : 'Paused in place';
