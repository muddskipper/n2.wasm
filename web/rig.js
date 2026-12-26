// Lite "muscle rig" view, shown instead of the realistic microscope render while the connectome is
// being used: the 24 body segments as coloured muscle strips, with thick faint glows inside for the
// main neuron tracts, brightening as their neurons fire. One cheap 2D canvas, no shaders.

import { headTail } from './map.js';

export const NSEG = 24;

/** Neuron tracts drawn inside the body. `side` is the offset across the body (-1 ventral .. +1 dorsal). */
export const TRACTS = [
  { id: 'dorsal', label: 'dorsal motor cord', classes: ['DA', 'DB', 'DD', 'AS'], color: [225, 160, 255], side: 0.55, width: 0.34, bins: true },
  { id: 'ventral', label: 'ventral motor cord', classes: ['VA', 'VB', 'VD'], color: [190, 130, 255], side: -0.55, width: 0.34, bins: true },
  { id: 'fwd', label: 'forward command', classes: ['AVB', 'PVC'], color: [255, 215, 120], side: 0.16, width: 0.3, bins: false },
  { id: 'back', label: 'backward command', classes: ['AVA', 'AVD', 'AVE'], color: [255, 150, 90], side: -0.16, width: 0.3, bins: false },
  { id: 'head', label: 'head steering', classes: ['RMD', 'RMDD', 'RMDV', 'SMDD', 'SMDV', 'SMBD', 'SMBV', 'RIA', 'RIM', 'RME'], color: [255, 190, 150], side: 0, width: 0.75, bins: false, span: [0, 4] },
  { id: 'sense', label: 'sensory', classes: null, type: 0, color: [120, 205, 255], side: 0, width: 0.45, bins: true },
];

/**
 * Which neurons feed each tract and where along the body (segment 0 = head .. 23 = tail).
 * Returns [{...tract, members: number[], bins: number[][]}] with `bins` set only for tracts that
 * follow the body (their neurons sit at different positions); the others glow uniformly.
 */
export function tractMembers(meta) {
  const { lo, hi, headSign } = headTail(meta);
  const span = Math.max(1e-9, hi - lo);
  const seg = (i) => {
    const u = (meta.pos3[i][1] - lo) / span;
    const f = headSign > 0 ? 1 - u : u; // 0 head .. 1 tail
    return Math.min(NSEG - 1, Math.max(0, Math.floor(f * NSEG)));
  };
  return TRACTS.map((t) => {
    const members = [];
    meta.names.forEach((_, i) => {
      if (t.classes ? t.classes.includes(meta.class[i]) : meta.type[i] === t.type) members.push(i);
    });
    const bins = t.bins ? Array.from({ length: NSEG }, () => []) : null;
    if (bins) for (const i of members) bins[seg(i)].push(i);
    return { ...t, members, bins };
  });
}

/** Mean glow of `idx` (0 when empty). */
function meanGlow(glow, idx) {
  let s = 0;
  for (const i of idx) s += glow[i];
  return idx.length ? s / idx.length : 0;
}

/**
 * Per-segment glow for a tract, 0..1. Body-following tracts average the neurons in each segment and
 * smooth over neighbours (empty segments borrow from the next ones); the rest are one value.
 */
export function tractGlow(tract, glow, out = new Float32Array(NSEG)) {
  if (!tract.bins) {
    const g = meanGlow(glow, tract.members);
    const [a, b] = tract.span || [0, NSEG];
    for (let k = 0; k < NSEG; k++) out[k] = k >= a && k < b ? g : 0;
    return out;
  }
  const raw = tract.bins.map((idx) => (idx.length ? meanGlow(glow, idx) : -1));
  for (let k = 0; k < NSEG; k++) {
    let s = 0, n = 0;
    for (let d = -2; d <= 2; d++) {
      const v = raw[k + d];
      if (v !== undefined && v >= 0) { const w = 3 - Math.abs(d); s += v * w; n += w; }
    }
    out[k] = n ? s / n : 0;
  }
  return out;
}

const DORSAL = [255, 120, 95], VENTRAL = [70, 215, 175];

export class Rig {
  constructor(canvas, meta) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.tracts = tractMembers(meta);
    this.g = this.tracts.map(() => new Float32Array(NSEG));
    this.w = 1;
    this.h = 1;
    this.dpr = 1;
  }

  resize(cssW, cssH, dpr) {
    this.dpr = Math.min(Math.max(dpr || 1, 1), 1.5);
    this.w = this.canvas.width = Math.max(1, Math.round(cssW * this.dpr));
    this.h = this.canvas.height = Math.max(1, Math.round(cssH * this.dpr));
  }

  /**
   * body: Float32Array(48) x[24], y[24]; mus: Float32Array(48) 0..1 contraction [2k] dorsal, [2k+1] ventral;
   * glow: per-neuron activity 0..1; cam: {x, y}; scale: backing pixels per body length.
   */
  draw(body, mus, glow, cam, scale, offX = 0) {
    const { ctx, w, h, dpr } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#060403';
    ctx.fillRect(0, 0, w, h);
    // centreline in pixels, and the unit normal at each point (dorsal side = +normal)
    const X = new Float32Array(NSEG), Y = new Float32Array(NSEG), NX = new Float32Array(NSEG), NY = new Float32Array(NSEG), HW = new Float32Array(NSEG);
    for (let k = 0; k < NSEG; k++) {
      X[k] = w / 2 + offX + (body[k] - cam.x) * scale;
      Y[k] = h / 2 + (body[NSEG + k] - cam.y) * scale;
    }
    for (let k = 0; k < NSEG; k++) {
      const a = Math.max(0, k - 1), b = Math.min(NSEG - 1, k + 1);
      const tx = X[b] - X[a], ty = Y[b] - Y[a], l = Math.hypot(tx, ty) || 1;
      NX[k] = -ty / l;
      NY[k] = tx / l;
      const u = k / (NSEG - 1);
      const prof = u < 0.1 ? 0.45 + 5.5 * u : u > 0.75 ? 1 - 2.6 * (u - 0.75) : 1; // blunt head, tapering tail
      HW[k] = 0.07 * scale * prof;
    }
    const P = (k, side) => [X[k] + NX[k] * HW[k] * side, Y[k] + NY[k] * HW[k] * side];

    // body outline, faint
    ctx.beginPath();
    for (let k = 0; k < NSEG; k++) { const [x, y] = P(k, 1); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    for (let k = NSEG - 1; k >= 0; k--) { const [x, y] = P(k, -1); ctx.lineTo(x, y); }
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,240,220,0.04)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,235,210,0.22)';
    ctx.lineWidth = dpr;
    ctx.stroke();

    // muscle strips: one dorsal and one ventral quad per segment, brighter as they contract
    for (let k = 0; k < NSEG; k++) {
      const k2 = Math.min(NSEG - 1, k + 1), k1 = k2 === k ? k - 1 : k;
      for (const [side, col, m] of [[1, DORSAL, mus[2 * k]], [-1, VENTRAL, mus[2 * k + 1]]]) {
        const a0 = P(k1, side), a1 = P(k1, 0.04 * side), b0 = P(k2, side), b1 = P(k2, 0.04 * side);
        ctx.beginPath();
        ctx.moveTo(a0[0], a0[1]); ctx.lineTo(b0[0], b0[1]); ctx.lineTo(b1[0], b1[1]); ctx.lineTo(a1[0], a1[1]);
        ctx.closePath();
        ctx.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${0.1 + 0.85 * m})`;
        ctx.fill();
      }
    }

    // neuron tracts: wide faint glow under a narrower brighter core, both additive
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    this.tracts.forEach((t, ti) => {
      const g = tractGlow(t, glow, this.g[ti]);
      const [r, gc, b] = t.color;
      for (let k = 0; k < NSEG - 1; k++) {
        const v = (g[k] + g[k + 1]) / 2;
        if (v < 0.03) continue;
        const a = P(k, t.side), c = P(k + 1, t.side);
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(c[0], c[1]);
        const hw = (HW[k] + HW[k + 1]) / 2;
        ctx.strokeStyle = `rgba(${r},${gc},${b},${0.03 + 0.2 * v})`;
        ctx.lineWidth = t.width * hw * 2.6; // thick faint halo
        ctx.stroke();
        ctx.strokeStyle = `rgba(${r},${gc},${b},${0.06 + 0.34 * v})`;
        ctx.lineWidth = t.width * hw * 0.9; // brighter core
        ctx.stroke();
      }
    });
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'butt';

    // key
    ctx.font = `${11 * dpr}px ui-monospace, Consolas, monospace`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let y = h - 76 * dpr;
    const x = w / 2 + offX - 150 * dpr; // under the worm, clear of the side panels
    const key = (col, text) => {
      ctx.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
      ctx.fillRect(x, y - 4 * dpr, 12 * dpr, 8 * dpr);
      ctx.fillStyle = 'rgba(240,225,200,0.8)';
      ctx.fillText(text, x + 18 * dpr, y);
      y += 15 * dpr;
    };
    key(DORSAL, 'dorsal muscles (brighter = contracting)');
    key(VENTRAL, 'ventral muscles');
    ctx.fillStyle = 'rgba(240,225,200,0.55)';
    ctx.fillText('glow inside = neuron tracts firing', x, y);
  }
}
