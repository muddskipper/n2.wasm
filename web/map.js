// Flat connectome wiring diagram: neurons in three bands (sensory / inter / motor) ordered head to tail,
// joined by curved synapse lines that light up with activity. Drawn on a transparent canvas-2D layer.
// Pure functions are Node-testable; the class touches the DOM only through the canvas it is given.

import { fitCanvas } from './layout.js';

const V_REST = -60;
const V_MAX = -10;
const BASELINE_TAU_S = 2.0;

/** Voltage -> 0..1 glow. */
export function glowFromVoltage(v, vRest, vMax) {
  const g = (v - vRest) / (vMax - vRest);
  return g > 0 ? Math.min(1, g) : 0; // NaN and anything at or below rest are silent
}

/**
 * Glow from change relative to the neuron's own recent baseline (like dF/F in calcium imaging),
 * plus a dim absolute-level term. The network sits depolarised, so absolute voltage alone is a
 * white blob; the change is what carries the crawling wave.
 */
export function activityGlow(v, baseline) {
  const g = 0.2 * glowFromVoltage(v, V_REST, V_MAX) + (v - baseline) / 15;
  return g > 0 ? Math.min(1, g) : 0; // NaN -> 0
}

/** Row-major 3x3 rotation: pitch about x applied after yaw about y. */
export function rotationMatrix(yaw, pitch) {
  const c = Math.cos(yaw), s = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  return [c, 0, s, sp * s, cp, -sp * c, -cp * s, sp, cp * c];
}

/**
 * Rotate `p` and apply perspective. The camera sits at z = -perspective looking toward +z, so
 * smaller depth = nearer = larger. Returns coordinates relative to the canvas centre.
 */
export function project(p, rot, viewScale, perspective) {
  const x = rot[0] * p[0] + rot[1] * p[1] + rot[2] * p[2];
  const y = rot[3] * p[0] + rot[4] * p[1] + rot[5] * p[2];
  const z = rot[6] * p[0] + rot[7] * p[1] + rot[8] * p[2];
  const scale = perspective / (perspective + z);
  return { x: x * viewScale * scale, y: y * viewScale * scale, depth: z, scale };
}

const PERSPECTIVE = 2.6;

export function nodeRadius(scale, base) {
  return Math.max(1, base * scale);
}

/** Merge left/right and numbered siblings into one node per class. */
export function mergeByClass(meta) {
  const index = new Map();
  const nodes = [];
  const nodeOf = new Array(meta.names.length);
  meta.names.forEach((_, i) => {
    const cls = meta.class[i];
    if (!index.has(cls)) {
      index.set(cls, nodes.length);
      nodes.push({ name: cls, members: [], pos: [0, 0, 0] });
    }
    const n = nodes[index.get(cls)];
    n.members.push(i);
    nodeOf[i] = index.get(cls);
  });
  for (const n of nodes) {
    n.pos = [0, 1, 2].map((k) => n.members.reduce((s, m) => s + meta.pos3[m][k], 0) / n.members.length);
  }
  return { nodes, nodeOf };
}

/**
 * Simplify the view by merging neighbouring neurons of the same type: leader clustering on the
 * soma positions, each node placed at the vector average (centroid) of its members.
 * radius 0 keeps all neurons, a larger radius merges more, Infinity merges by neuron class.
 */
export function clusterByDistance(meta, radius, byClass = false) {
  if (radius === Infinity) return mergeByClass(meta);
  if (byClass) return clusterClasses(meta, radius);
  const nodes = [];
  const nodeOf = new Array(meta.names.length);
  const sums = [];
  meta.names.forEach((name, i) => {
    const p = meta.pos3[i];
    let best = -1, bestD = radius;
    for (let k = 0; k < nodes.length; k++) {
      if (meta.type[nodes[k].members[0]] !== meta.type[i]) continue;
      const c = nodes[k].pos;
      const d = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
      if (d < bestD) { bestD = d; best = k; }
    }
    if (best < 0) {
      nodes.push({ name, members: [i], pos: [p[0], p[1], p[2]] });
      sums.push([p[0], p[1], p[2]]);
      nodeOf[i] = nodes.length - 1;
    } else {
      const n = nodes[best];
      n.members.push(i);
      for (let k = 0; k < 3; k++) { sums[best][k] += p[k]; n.pos[k] = sums[best][k] / n.members.length; }
      nodeOf[i] = best;
    }
  });
  nodes.forEach((n) => { if (n.members.length > 1) n.name = meta.class[n.members[0]]; });
  return { nodes, nodeOf };
}

/**
 * Class merging plus the distance slider: left/right pairs and numbered siblings become one node per
 * class first, then neighbouring classes of the same type merge within `radius` (at the member-weighted
 * average position). radius 0 is plain class merging.
 */
export function clusterClasses(meta, radius) {
  const base = mergeByClass(meta);
  if (!(radius > 0)) return base;
  const nodes = [];
  const sums = [];
  const nodeOf = new Array(meta.names.length);
  base.nodes.forEach((cn) => {
    const type = meta.type[cn.members[0]];
    let best = -1, bestD = radius;
    for (let k = 0; k < nodes.length; k++) {
      if (meta.type[nodes[k].members[0]] !== type) continue;
      const c = nodes[k].pos;
      const d = Math.hypot(cn.pos[0] - c[0], cn.pos[1] - c[1], cn.pos[2] - c[2]);
      if (d < bestD) { bestD = d; best = k; }
    }
    if (best < 0) {
      nodes.push({ name: cn.name, members: cn.members.slice(), pos: cn.pos.slice() });
      sums.push(cn.pos.map((x) => x * cn.members.length));
      best = nodes.length - 1;
    } else {
      const n = nodes[best];
      n.members.push(...cn.members);
      for (let k = 0; k < 3; k++) { sums[best][k] += cn.pos[k] * cn.members.length; n.pos[k] = sums[best][k] / n.members.length; }
    }
    for (const m of cn.members) nodeOf[m] = best;
  });
  return { nodes, nodeOf };
}

/** Named neuron-class sets for the pathway focus. Tokens are exact class names. */
export const PATHWAYS = {
  locomotion: ['AVA', 'AVB', 'AVD', 'AVE', 'PVC', 'DA', 'DB', 'VA', 'VB', 'DD', 'VD', 'AS'],
  touch: ['ALM', 'AVM', 'PLM', 'PVD', 'FLP'],
  chemo: ['ASE', 'AWA', 'AWC', 'AIY', 'AIZ', 'RIA'],
  head: ['SMDD', 'SMDV', 'RMD', 'RMDD', 'RMDV', 'SMBD', 'SMBV', 'RME'],
};

/** Callout flags, in the spirit of the labelled circuit diagrams in Cook 2019 and Wen 2012. */
export const FLAGS = [
  { cls: 'AVA', text: 'AVA: backward command' },
  { cls: 'AVB', text: 'AVB: forward command' },
  { cls: 'AVD', text: 'AVD: backward, touch relay' },
  { cls: 'PVC', text: 'PVC: forward command' },
  { cls: 'DB', text: 'DB: forward motor (excites)' },
  { cls: 'VB', text: 'VB: forward motor (excites)' },
  { cls: 'DA', text: 'DA: backward motor' },
  { cls: 'VA', text: 'VA: backward motor' },
  { cls: 'DD', text: 'DD: GABA, cross-inhibits' },
  { cls: 'VD', text: 'VD: GABA, cross-inhibits' },
  { cls: 'ALM', text: 'ALM: anterior touch' },
  { cls: 'AVM', text: 'AVM: anterior touch' },
  { cls: 'PLM', text: 'PLM: posterior touch' },
  { cls: 'ASE', text: 'ASE: salt sensing' },
  { cls: 'AWA', text: 'AWA: odour sensing' },
  { cls: 'RIA', text: 'RIA: head steering' },
  { cls: 'RMD', text: 'RMD: neck motor' },
  { cls: 'RIM', text: 'RIM: reversal gate' },
  { cls: 'AVE', text: 'AVE: backward command' },
  { cls: 'AFD', text: 'AFD: temperature sensing' },
  { cls: 'ASH', text: 'ASH: pain / avoidance' },
  { cls: 'AWC', text: 'AWC: odour sensing' },
  { cls: 'AIY', text: 'AIY: chemotaxis relay' },
  { cls: 'AIB', text: 'AIB: turning interneuron' },
  { cls: 'FLP', text: 'FLP: harsh head touch' },
  { cls: 'PVD', text: 'PVD: harsh touch' },
  { cls: 'URX', text: 'URX: oxygen sensing' },
];

/** What firing a neuron does to the worm (codes of core/data/reactions.json). */
export const REACTIONS = [null,
  { verb: 'worm reverses', color: '255,90,170' },
  { verb: 'worm speeds up', color: '120,255,140' },
  { verb: 'worm slows down', color: '120,200,255' },
  { verb: 'worm turns', color: '255,225,90' },
];

/** Circuit-diagram edge styling: arrows excite, bars inhibit, dashed lines are gap junctions. */
export function edgeStyle(kind, sign) {
  if (kind === 'gap') return { color: '120,230,160', dash: [3, 3], arrow: 'none' };
  return sign < 0 ? { color: '90,200,255', dash: [], arrow: 'bar' } : { color: '255,170,90', dash: [], arrow: 'arrow' };
}

/** Control point of the gently curved wire from `sa` to `sb`; the bow flips with direction so a reciprocal pair does not overlap. */
function bowPoint(sa, sb, e) {
  const dx = sb.x - sa.x, dy = sb.y - sa.y, len = Math.hypot(dx, dy) || 1;
  const bow = (e.a < e.b ? 1 : -1) * 0.16 * len;
  return [(sa.x + sb.x) / 2 - (dy / len) * bow, (sa.y + sb.y) / 2 + (dx / len) * bow];
}

/** Frame-rate-independent exponential ease of `cur` toward `target` with time constant `tau` (s). */
export function easeToward(cur, target, dt, tau) {
  return cur + (target - cur) * (1 - Math.exp(-Math.max(0, dt) / tau));
}

/** Anterior-posterior extent of the somata (map coordinate pos3[i][1]) and which end is the head (+1 = larger values). */
export function headTail(meta) {
  let lo = Infinity, hi = -Infinity;
  for (const p of meta.pos3) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
  const ava = meta.names.indexOf('AVAL'); // AVA's soma is in the head
  return { lo, hi, headSign: ava >= 0 && meta.pos3[ava][1] < (lo + hi) / 2 ? -1 : 1 };
}

/** Vertical extent of the sensory, inter and motor bands in the unit square (gaps leave room for wires). */
export const BANDS = [[0.03, 0.27], [0.37, 0.63], [0.73, 0.97]];
const NODE_RX = 0.0105, NODE_RY = 0.0125; // minimum node spacing in unit-square units (about 8 px at 760x640)

/**
 * Flat wiring-diagram layout in the unit square. x follows the head-to-tail position of the soma
 * (head on the left), y is the node's band by neuron type (sensory on top, motor at the bottom);
 * inside a band, overlapping nodes are pushed apart (mostly vertically) so every one stays visible.
 * Deterministic: the same nodes always land in the same place.
 */
export function flatLayout(nodes, meta) {
  const { lo, hi, headSign } = headTail(meta);
  const span = Math.max(1e-9, hi - lo);
  // most somata crowd into the head, so x blends true head-to-tail position with rank order
  // (monotonic in position, but the dense head region gets room to breathe)
  const sorted = meta.pos3.map((p) => p[1]).sort((a, b) => a - b);
  const rank = (ap) => {
    let a = 0, b = sorted.length;
    while (a < b) { const m = (a + b) >> 1; if (sorted[m] < ap) a = m + 1; else b = m; }
    return a / sorted.length;
  };
  const pts = nodes.map((n, i) => {
    const t = meta.type[n.members[0]];
    const band = BANDS[t] ? t : 1;
    const u = 0.3 * ((n.pos[1] - lo) / span) + 0.7 * rank(n.pos[1]);
    const x = 0.02 + 0.96 * (headSign > 0 ? 1 - u : u);
    const seed = (Math.sin((i + 1) * 12.9898) * 43758.5453) % 1; // deterministic scatter in (-1, 1)
    const [y0, y1] = BANDS[band];
    return { x, y: (y0 + y1) / 2 + seed * (y1 - y0) * 0.45, band };
  });
  for (let band = 0; band < BANDS.length; band++) {
    const g = pts.filter((p) => p.band === band);
    const [y0, y1] = BANDS[band];
    for (let it = 0; it < 90; it++) {
      for (let i = 0; i < g.length; i++) {
        for (let j = i + 1; j < g.length; j++) {
          const dx = (g[i].x - g[j].x) / NODE_RX, dy = (g[i].y - g[j].y) / NODE_RY;
          const d2 = dx * dx + dy * dy;
          if (d2 >= 1) continue;
          const d = Math.sqrt(d2);
          const push = (1 - d) * 0.5;
          const ux = d > 1e-6 ? dx / d : 0, uy = d > 1e-6 ? dy / d : (i + j) % 2 ? 1 : -1;
          g[i].x += ux * push * NODE_RX * 0.3; g[j].x -= ux * push * NODE_RX * 0.3;
          g[i].y += uy * push * NODE_RY; g[j].y -= uy * push * NODE_RY;
        }
      }
      for (const p of g) { p.y = Math.min(y1, Math.max(y0, p.y)); p.x = Math.min(0.99, Math.max(0.01, p.x)); }
    }
  }
  return pts.map((p) => ({ x: p.x, y: p.y }));
}

// force-directed graph layout tuning (unit-square distances)
const REPEL = 5e-6, SPRING = 0.02, REST = 0.08, GRAVITY = 0.004;

const TYPE_COLOR = [[110, 200, 255], [255, 205, 130], [215, 150, 255]]; // sensory, inter, motor

/** Strongest chemical edges as [pre, post, weight], optionally restricted to a neuron set. */
export function topEdges(meta, n, filter) {
  const e = meta.edges.filter(([a, b]) => a !== b && (!filter || (filter.has(a) && filter.has(b))));
  e.sort((p, q) => q[2] - p[2]);
  return e.slice(0, n).map((x) => [x[0], x[1], x[2]]);
}

export class ConnectomeMap {
  constructor(canvas, meta) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.meta = meta;
    this.radius = 0;
    this.byClass = false; // merge left/right pairs into classes (the radius slider then merges classes further)
    this.focus = null;
    this.zoom = 1;
    this.zoomTarget = 1;
    this.center = [0.5, 0.5]; // unit-square point the view is centred on
    this.centerTarget = [0.5, 0.5]; // eases toward the focused neuron, or back to the middle
    this.focusMember = -1; // neuron index the camera is focused on, or -1
    this.dragging = false;
    this.dragNode = -1; // node being pulled around in graph layout
    this.dragDepth = 0; // its depth when grabbed, so it follows the pointer in the screen plane
    this.yaw = -0.5; // 3D graph view: drag empty space to rotate the cloud
    this.pitch = 0.3;
    this.center3 = [0, 0, 0]; // 3D point the graph view is centred on (eases to the focused neuron)
    this.view = null; // projection used by the last graph draw (for dragging nodes in 3D)
    this.idle = false; // true while the viewer is not being used: skips the costly extras (halos, flags, magnifier)
    this.cssW = canvas.width;
    this.cssH = canvas.height;
    this.dpr = 1;
    this.last = []; // screen positions for hit testing
    this.ablated = new Set(); // neuron indices drawn with a red ring
    this.base = new Float32Array(meta.names.length); // slow per-neuron voltage baseline
    this.glow = new Float32Array(meta.names.length); // last drawn activity glow per neuron
    this.hasBase = false;
    this.hover = null; // {x, y} in CSS px while the pointer is over the canvas
    this.opts = { labels: true, chem: true, gap: true, exc: true, inh: true, bloom: 0.45, magnifier: true, layout: 'wiring', forces: { repel: 1, link: 1, dist: 1, center: 1 }, reactive: true }; // forces: multipliers on the graph-view tuning, like Obsidian's sliders
    this.cache = new Map();
    this.fires = []; // {members, age}: neurons fired from the viewer, animated for about 1.6 s
    this.react = null; // per-neuron [code, strength] from the reaction survey
    this.#bind();
  }

  /** Cluster + aggregated edges + flat layout for a simplification radius (cached). */
  #level(radius) {
    const key = radius === Infinity ? 'inf' : `${radius.toFixed(3)}${this.byClass ? 'c' : ''}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const c = clusterByDistance(this.meta, radius, this.byClass);
    const chem = new Map(), gap = new Map();
    const add = (m, a, b, w, s) => {
      if (a === b) return;
      const k = a * 4096 + b;
      const e = m.get(k) || { a, b, exc: 0, inh: 0, w: 0 };
      if (s < 0) e.inh += w; else e.exc += w;
      e.w += w;
      m.set(k, e);
    };
    for (const [a, b, w] of this.meta.edges) add(chem, c.nodeOf[a], c.nodeOf[b], w, this.meta.sign[a]);
    for (const [a, b, w] of this.meta.gap) add(gap, Math.min(c.nodeOf[a], c.nodeOf[b]), Math.max(c.nodeOf[a], c.nodeOf[b]), w, 1);
    const top = (m, n) => [...m.values()].sort((p, q) => q.w - p.w).slice(0, n);
    const lvl = { ...c, chem: top(chem, 320), gap: top(gap, 160), pos: flatLayout(c.nodes, this.meta) };
    this.cache.set(key, lvl);
    return lvl;
  }

  get level() {
    return this.#level(this.radius);
  }

  /** Simplification slider: 0 = every neuron, up to ~0.6 = heavily merged, Infinity = by class. */
  setSimplify(radius) {
    this.radius = radius === Infinity ? Infinity : Math.max(0, Math.min(0.6, radius));
  }

  setByClass(on) {
    this.byClass = !!on;
  }

  setMode(mode) {
    this.setSimplify(mode === 'merged' ? Infinity : 0);
  }

  setFocus(name) {
    this.focus = name && PATHWAYS[name] ? name : null;
  }

  /** Load the survey of which neurons make the worm react when fired: {name: [code, strength]}. */
  setReactions(obj) {
    this.react = this.meta.names.map((n) => obj[n] || [0, 0]);
  }

  /** Reaction of a node (strongest of its members): {code, strength, verb, color} or null. */
  reactionOf(members) {
    if (!this.react) return null;
    let best = null;
    for (const m of members) {
      const [code, strength] = this.react[m];
      if (code > 0 && (!best || strength > best.strength)) best = { code, strength, ...REACTIONS[code] };
    }
    return best;
  }

  /** Reaction text for the node under the pointer, e.g. "firing it: worm reverses". */
  reactionAt(px, py) {
    const h = this.#hitItem(px, py);
    const r = h && this.reactionOf(h.members);
    return r ? `firing it: ${r.verb}` : null;
  }

  /** Fire neurons from the viewer: starts the flash, ripple and travelling pulses along their outgoing wires. */
  fire(members) {
    this.fires.push({ members: [...members], age: 0 });
    if (this.fires.length > 12) this.fires.shift();
  }

  setPointer(x, y) {
    this.hover = x === null ? null : { x, y };
  }

  /** 'wiring' (fixed layered diagram) or 'graph' (animated 3D force-directed cloud you can rotate and pull on). */
  setLayout(mode) {
    this.opts.layout = mode === 'graph' ? 'graph' : 'wiring';
    if (this.opts.layout === 'graph') this.#graphState(this.level).alpha = 1; // let it unfold from the wiring layout
  }

  /** Graph-view force sliders (multipliers, 1 = default): repel, link (spring strength), dist (link distance), center. */
  setForce(name, value) {
    if (!(name in this.opts.forces) || !Number.isFinite(value)) return;
    this.opts.forces[name] = Math.min(4, Math.max(0, value));
    if (this.level.g) this.level.g.alpha = Math.max(this.level.g.alpha, 0.6); // wake the network so it re-settles
  }

  #graphState(lvl) {
    if (!lvl.g) {
      const n = lvl.pos.length;
      // start from the wiring layout (centred on the origin), scattered in depth so it unfolds into a cloud
      const pos = lvl.pos.map((p, i) => ({ x: p.x - 0.5, y: p.y - 0.5, z: (((Math.sin((i + 1) * 78.233) * 43758.5453) % 1) * 0.5) }));
      lvl.g = { pos, vx: new Float32Array(n), vy: new Float32Array(n), vz: new Float32Array(n), alpha: 1 };
    }
    return lvl.g;
  }

  /** One 3D force-directed step: neighbours repel, synapses are springs, a weak pull keeps it centred. Always a little alive. */
  #stepGraph(lvl, dtSec) {
    const g = this.#graphState(lvl), P = g.pos, n = P.length;
    const k = Math.min(3, dtSec * 60);
    const F = this.opts.forces, repel = REPEL * F.repel, spring = SPRING * F.link, rest = REST * F.dist, gravity = GRAVITY * F.center;
    g.alpha = Math.max(0.04, g.alpha * Math.pow(0.985, k));
    const fx = new Float32Array(n), fy = new Float32Array(n), fz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = P[i].x - P[j].x, dy = P[i].y - P[j].y, dz = P[i].z - P[j].z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > 0.16) continue;
        if (d2 < 1e-10) { fx[i] += 1e-4; fy[j] += 1e-4; continue; }
        const d = Math.max(0.01, Math.sqrt(d2)), f = repel / d; // 1/d repulsion, capped when nodes overlap
        const ux = dx / Math.sqrt(d2), uy = dy / Math.sqrt(d2), uz = dz / Math.sqrt(d2);
        fx[i] += ux * f; fy[i] += uy * f; fz[i] += uz * f;
        fx[j] -= ux * f; fy[j] -= uy * f; fz[j] -= uz * f;
      }
    }
    lvl.wires ||= [...lvl.chem, ...lvl.gap];
    for (const e of lvl.wires) {
      const dx = P[e.b].x - P[e.a].x, dy = P[e.b].y - P[e.a].y, dz = P[e.b].z - P[e.a].z;
      const d = Math.hypot(dx, dy, dz) + 1e-6;
      const f = spring * (d - rest) * Math.min(1, 0.25 + e.w / 6);
      fx[e.a] += (dx / d) * f; fy[e.a] += (dy / d) * f; fz[e.a] += (dz / d) * f;
      fx[e.b] -= (dx / d) * f; fy[e.b] -= (dy / d) * f; fz[e.b] -= (dz / d) * f;
    }
    for (let i = 0; i < n; i++) {
      fx[i] -= P[i].x * gravity; fy[i] -= P[i].y * gravity; fz[i] -= P[i].z * gravity;
      if (i === this.dragNode) { g.vx[i] = g.vy[i] = g.vz[i] = 0; continue; }
      g.vx[i] = (g.vx[i] + fx[i] * g.alpha * k) * 0.8;
      g.vy[i] = (g.vy[i] + fy[i] * g.alpha * k) * 0.8;
      g.vz[i] = (g.vz[i] + fz[i] * g.alpha * k) * 0.8;
      P[i].x = Math.min(0.7, Math.max(-0.7, P[i].x + g.vx[i]));
      P[i].y = Math.min(0.7, Math.max(-0.7, P[i].y + g.vy[i]));
      P[i].z = Math.min(0.7, Math.max(-0.7, P[i].z + g.vz[i]));
    }
    return P;
  }

  /** CSS pixels per unit-square unit at zoom 1: the diagram fills the whole canvas, whatever its shape. */
  #unit() {
    return [Math.max(1, this.cssW) * 0.97, Math.max(1, this.cssH) * 0.9];
  }

  #bind() {
    const c = this.canvas;
    if (!c.addEventListener) return;
    let lx = 0, ly = 0;
    // The viewer owns the mouse: no context menu (right-drag pans too), no text selection or native
    // drag-and-drop, no middle-click autoscroll.
    for (const type of ['contextmenu', 'dragstart', 'selectstart', 'auxclick']) c.addEventListener(type, (e) => e.preventDefault());
    c.addEventListener('mousedown', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const r0 = c.getBoundingClientRect();
      const grab = this.opts.layout === 'graph' ? this.#hitItem(e.clientX - r0.left, e.clientY - r0.top) : null;
      this.dragNode = grab ? grab.id : -1; // grabbing a node pulls it; grabbing empty space rotates (graph) or pans (wiring)
      this.dragDepth = grab ? grab.z || 0 : 0;
      this.dragging = true;
      lx = e.clientX;
      ly = e.clientY;
      try { c.setPointerCapture?.(e.pointerId); } catch { /* synthetic events have no active pointer */ }
    });
    c.addEventListener('pointermove', (e) => {
      const r = c.getBoundingClientRect();
      this.setPointer(e.clientX - r.left, e.clientY - r.top);
      if (!this.dragging) return;
      const [ux, uy] = this.#unit();
      if (this.opts.layout === 'graph') {
        const v = this.view;
        if (this.dragNode >= 0 && v) {
          // pull the node in the screen plane at the depth it was grabbed: invert the rotation and perspective
          const g = this.#graphState(this.level), p = g.pos[this.dragNode];
          const sp = PERSPECTIVE / (PERSPECTIVE + this.dragDepth);
          const rx = ((e.clientX - r.left) * v.d - v.W / 2) / (v.s * sp), ry = ((e.clientY - r.top) * v.d - v.H / 2) / (v.s * sp), rz = this.dragDepth, R = v.rot;
          p.x = R[0] * rx + R[3] * ry + R[6] * rz + v.c[0];
          p.y = R[1] * rx + R[4] * ry + R[7] * rz + v.c[1];
          p.z = R[2] * rx + R[5] * ry + R[8] * rz + v.c[2];
          g.alpha = Math.max(g.alpha, 0.4); // wake the network so the neighbours follow
        } else if (this.dragNode < 0) {
          this.yaw -= (e.clientX - lx) * 0.008;
          this.pitch = Math.max(-1.4, Math.min(1.4, this.pitch - (e.clientY - ly) * 0.008));
        }
        lx = e.clientX; ly = e.clientY;
        return;
      }
      // drag pans the diagram (the pan is also where the camera wants to be, so it does not spring back)
      this.centerTarget = [this.centerTarget[0] - (e.clientX - lx) / (ux * this.zoom), this.centerTarget[1] - (e.clientY - ly) / (uy * this.zoom)];
      this.center = this.centerTarget.slice();
      lx = e.clientX;
      ly = e.clientY;
    });
    const up = () => { this.dragging = false; this.dragNode = -1; };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', () => this.setPointer(null));
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      const [ux, uy] = this.#unit();
      const z0 = this.zoomTarget, z1 = Math.max(1, Math.min(10, z0 * (e.deltaY > 0 ? 0.92 : 1.08)));
      // zoom about the pointer: the unit-square point under it stays put
      const ox = (e.clientX - r.left - r.width / 2) / ux, oy = (e.clientY - r.top - r.height / 2) / uy;
      this.zoomTarget = z1;
      this.centerTarget = [this.centerTarget[0] + ox / z0 - ox / z1, this.centerTarget[1] + oy / z0 - oy / z1];
    }, { passive: false });
  }

  /** Focus the camera on the neuron (or merged node) under the pointer; false if there is none. */
  focusAt(px, py) {
    const h = this.#hitItem(px, py);
    if (!h) return false;
    this.focusMember = h.index;
    this.zoomTarget = Math.max(this.zoomTarget, this.opts.layout === 'graph' ? 2 : 3);
    const lvl = this.level;
    const p = lvl.pos[lvl.nodeOf[h.index]];
    this.centerTarget = [p.x, p.y]; // (the graph view follows the node's 3D position in draw)
    return true;
  }

  /** Reset the camera completely: no focus, default zoom, centred, default rotation (3D graph). */
  resetView() {
    this.focusMember = -1;
    this.zoom = this.zoomTarget = 1;
    this.center = [0.5, 0.5];
    this.centerTarget = [0.5, 0.5];
    this.center3 = [0, 0, 0];
    this.yaw = -0.5;
    this.pitch = 0.3;
  }

  /** Back to the whole-diagram view. */
  clearFocus() {
    this.focusMember = -1;
    this.zoomTarget = 1;
    this.centerTarget = [0.5, 0.5];
  }

  resize(cssW, cssH, dpr) {
    const { w, h } = fitCanvas(cssW, cssH, dpr, 1.5);
    this.canvas.width = w;
    this.canvas.height = h;
    this.cssW = cssW;
    this.cssH = cssH;
    this.dpr = w / Math.max(1, cssW);
  }

  /** Index of the neuron under (px, py) in CSS pixels, or -1. Merged nodes return their first member. */
  hit(px, py) {
    const h = this.#hitItem(px, py);
    return h ? h.index : -1;
  }

  /** All neuron indices of the node under the pointer (one when unmerged, a cluster when merged). */
  hitMembers(px, py) {
    const h = this.#hitItem(px, py);
    return h ? h.members : [];
  }

  /** Label for the node under the pointer, e.g. "AVAL" or "AVA (2)". */
  labelAt(px, py) {
    const h = this.#hitItem(px, py);
    if (!h) return null;
    return h.members.length === 1 ? this.meta.names[h.members[0]] : `${this.meta.class[h.members[0]]} (${h.members.length})`;
  }

  #hitItem(px, py) {
    let best = null, bestD = Infinity;
    for (const s of this.last) {
      const d = Math.hypot(px - s.x, py - s.y);
      if (d <= Math.max(s.r, 6) && d < bestD) {
        best = s;
        bestD = d;
      }
    }
    return best;
  }

  /** v: Float32Array of 302 membrane voltages (mV); dtSec = time since the last draw. */
  draw(v, dtSec = 1 / 60) {
    const { ctx, canvas, opts } = this;
    const W = canvas.width, H = canvas.height, d = this.dpr;
    const lvl = this.level;
    const graph = opts.layout === 'graph';
    const layoutPos = graph ? this.#stepGraph(lvl, dtSec) : lvl.pos;
    if (graph) { // the 3D camera follows the focused neuron, or sits at the middle of the cloud
      const fp = this.focusMember >= 0 ? layoutPos[lvl.nodeOf[this.focusMember]] : null;
      const tgt = fp ? [fp.x, fp.y, fp.z] : [0, 0, 0];
      this.center3 = this.center3.map((c, i) => easeToward(c, tgt[i], dtSec, 0.18));
    }
    // ease the camera toward its target (a focused neuron, or the whole diagram)
    this.center = this.center.map((c, i) => easeToward(c, this.centerTarget[i], dtSec, 0.18));
    this.zoom = easeToward(this.zoom, this.zoomTarget, dtSec, 0.18);
    const fnode = this.focusMember >= 0 ? lvl.nodes[lvl.nodeOf[this.focusMember]] : null;
    const sx = W * 0.97 * this.zoom, sy = H * 0.9 * this.zoom;
    const rot = graph ? rotationMatrix(this.yaw, this.pitch) : null, s3 = Math.min(W, H) * 1.05 * this.zoom;
    if (graph) this.view = { s: s3, rot, c: this.center3, W, H, d };
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H); // transparent: whatever is behind the panel shows through

    if (!this.hasBase) { this.base.set(v); this.hasBase = true; }
    const k = 1 - Math.exp(-Math.max(0, dtSec) / BASELINE_TAU_S);
    for (let i = 0; i < v.length; i++) {
      const vi = Number.isFinite(v[i]) ? v[i] : this.base[i];
      this.base[i] += (vi - this.base[i]) * k;
      this.glow[i] = activityGlow(v[i], this.base[i]);
    }

    for (const f of this.fires) {
      f.age += Math.min(dtSec, 0.1);
      if (f.age < 0.7) for (const m of f.members) this.glow[m] = 1; // the fired neuron blazes while it is driven
    }
    this.fires = this.fires.filter((f) => f.age < 1.7);
    const focusSet = this.focus ? new Set(PATHWAYS[this.focus]) : null;
    const items = lvl.nodes.map((n, id) => ({ index: n.members[0], members: n.members, id, name: n.name }));
    const glowOf = (it) => it.members.reduce((s, m) => s + this.glow[m], 0) / it.members.length;
    const proj = items.map((it) => {
      const p = layoutPos[it.id];
      const inFocus = !focusSet || it.members.some((m) => focusSet.has(this.meta.class[m]));
      const type = this.meta.type[it.members[0]];
      if (graph) {
        const q = project([p.x - this.center3[0], p.y - this.center3[1], p.z - this.center3[2]], rot, s3, PERSPECTIVE);
        // nearer nodes are bigger and brighter, far ones fade into the cloud
        return { it, glow: glowOf(it), inFocus, x: W / 2 + q.x, y: H / 2 + q.y, type, depth: q.depth, scale: q.scale, fade: Math.min(1, Math.max(0.3, 0.7 - 0.8 * q.depth)) };
      }
      return { it, glow: glowOf(it), inFocus, x: W / 2 + (p.x - this.center[0]) * sx, y: H / 2 + (p.y - this.center[1]) * sy, type, depth: 0, scale: 1, fade: 1 };
    });
    const byId = new Map(proj.map((s) => [s.it.id, s]));
    const hovered = this.hover && opts.magnifier ? this.#hitItem(this.hover.x, this.hover.y) : null;
    // edges of the hovered neuron light up; with no hover, the focused neuron's do
    const hoverId = hovered ? hovered.id : fnode ? lvl.nodeOf[this.focusMember] : -1;
    if (!graph) this.#drawAxes(W, H, d, sx, sy);

    // wires: arrows excite, bars inhibit, dashed lines are gap junctions; brightness follows presynaptic activity
    const drawEdges = (list, kind) => {
      for (const e of list) {
        const sa = byId.get(e.a), sb = byId.get(e.b);
        if (!sa || !sb) continue;
        if (focusSet && !(sa.inFocus && sb.inFocus)) continue;
        const sign = e.inh > e.exc ? -1 : 1;
        if (kind === 'chem' && (sign < 0 ? !opts.inh : !opts.exc)) continue;
        const st = edgeStyle(kind, sign);
        const near = e.a === hoverId || e.b === hoverId;
        let alpha = near ? 0.95 : Math.min(0.85, 0.07 + 0.05 * Math.min(e.w, 4) / 4 + 0.7 * sa.glow);
        if (hoverId >= 0 && !near) alpha *= 0.45;
        alpha *= (sa.fade + sb.fade) / 2;
        const lw = (near ? 1.8 : 0.8 + 0.9 * sa.glow) * d;
        ctx.setLineDash(st.dash.map((x) => x * d));
        // gently curved wires; the bow flips with direction so a reciprocal pair does not overlap
        const [qx, qy] = bowPoint(sa, sb, e);
        const wire = () => { ctx.beginPath(); ctx.moveTo(sa.x, sa.y); ctx.quadraticCurveTo(qx, qy, sb.x, sb.y); ctx.stroke(); };
        if (alpha > 0.1 && !this.idle) { // dark casing so a lit wire reads over the bright plate as well as the dark surround
          ctx.strokeStyle = `rgba(0,0,0,${Math.min(0.5, alpha * 0.6)})`;
          ctx.lineWidth = lw + 2 * d;
          wire();
        }
        ctx.strokeStyle = `rgba(${st.color},${alpha})`;
        ctx.fillStyle = ctx.strokeStyle;
        ctx.lineWidth = lw;
        wire();
        if (st.arrow !== 'none' && (near || sa.glow > 0.15)) {
          const ang = Math.atan2(sb.y - qy, sb.x - qx), alen = 5 * d;
          const ex = sb.x - Math.cos(ang) * 6 * d, ey = sb.y - Math.sin(ang) * 6 * d;
          ctx.setLineDash([]);
          ctx.beginPath();
          if (st.arrow === 'arrow') {
            ctx.moveTo(ex + Math.cos(ang) * alen, ey + Math.sin(ang) * alen);
            ctx.lineTo(ex + Math.cos(ang + 2.6) * alen, ey + Math.sin(ang + 2.6) * alen);
            ctx.lineTo(ex + Math.cos(ang - 2.6) * alen, ey + Math.sin(ang - 2.6) * alen);
            ctx.closePath();
            ctx.fill();
          } else {
            ctx.moveTo(ex + Math.cos(ang + 1.57) * alen * 0.7, ey + Math.sin(ang + 1.57) * alen * 0.7);
            ctx.lineTo(ex + Math.cos(ang - 1.57) * alen * 0.7, ey + Math.sin(ang - 1.57) * alen * 0.7);
            ctx.stroke();
          }
        }
      }
    };
    if (opts.chem) drawEdges(lvl.chem, 'chem');
    if (opts.gap) drawEdges(lvl.gap, 'gap');
    ctx.setLineDash([]);

    // neurons: dim ones first so the active ones sit on top; the bloom is a soft halo, the core stays crisp
    if (graph) proj.sort((a, b) => b.depth - a.depth); // far to near
    else proj.sort((a, b) => a.glow - b.glow);
    this.last = [];
    const bloom = opts.bloom;
    for (const s of proj) {
      const [r, g, b] = TYPE_COLOR[s.type] || TYPE_COLOR[1];
      const dim = s.inFocus ? 1 : 0.08;
      const merged = s.it.members.length > 1;
      const base = (merged ? 3.4 + Math.min(3, Math.sqrt(s.it.members.length)) : 2.8) * d * (0.7 + this.zoom * 0.3);
      const core = nodeRadius(s.scale, base);
      const a = (0.5 + s.glow * 0.5) * dim * s.fade;
      if (!this.idle && bloom > 0.02 && s.glow > 0.04) {
        const halo = core * (1.2 + 2.6 * bloom * s.glow);
        const grad = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, halo);
        grad.addColorStop(0, `rgba(${r},${g},${b},${a * bloom})`);
        grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(s.x, s.y, halo, 0, Math.PI * 2);
        ctx.fill();
      }
      const rad = core * (0.75 + 0.35 * s.glow);
      ctx.fillStyle = `rgba(0,0,0,${0.5 * dim})`; // dark rim keeps the dot visible on any background
      ctx.beginPath();
      ctx.arc(s.x, s.y, rad + d, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(${r},${g},${b},${a})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, rad, 0, Math.PI * 2);
      ctx.fill();
      this.last.push({ x: s.x / d, y: s.y / d, r: core / d, index: s.it.index, members: s.it.members, id: s.it.id, z: s.depth });
      if (s.it.members.some((m) => this.ablated.has(m))) {
        ctx.strokeStyle = 'rgba(255,90,70,0.9)';
        ctx.lineWidth = Math.max(1.5, d * 1.2);
        ctx.beginPath();
        ctx.arc(s.x, s.y, Math.max(4 * d, core), 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    this.#drawFireAndReactions(proj, lvl, d);
    if (opts.labels) this.#drawFlags(proj, d, lvl, hoverId);
    if (hovered) this.#drawMagnifier(hovered, d);
  }

  /** Rings around neurons that make the worm react, and the animation of neurons fired from the viewer. */
  #drawFireAndReactions(proj, lvl, d) {
    const { ctx } = this;
    const byId = new Map(proj.map((s) => [s.it.id, s]));
    if (this.reactive()) {
      for (const s of proj) {
        const r = this.reactionOf(s.it.members);
        if (!r || !s.inFocus) continue;
        const rad = (s.it.members.length > 1 ? 7 : 5.5) * d * s.scale * (0.7 + this.zoom * 0.3);
        ctx.strokeStyle = `rgba(${r.color},${(0.55 + 0.4 * r.strength) * s.fade})`;
        ctx.lineWidth = 1.8 * d;
        ctx.beginPath();
        ctx.arc(s.x, s.y, rad, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (!this.fires.length) return;
    ctx.globalCompositeOperation = 'lighter';
    for (const f of this.fires) {
      const ids = new Set(f.members.map((m) => lvl.nodeOf[m]));
      const fade = Math.max(0, 1 - f.age / 1.7);
      for (const id of ids) {
        const s = byId.get(id);
        if (!s) continue;
        // expanding ripples from the fired neuron
        for (const delay of [0, 0.22]) {
          const t = f.age - delay;
          if (t < 0 || t > 1.2) continue;
          ctx.strokeStyle = `rgba(255,245,200,${0.85 * (1 - t / 1.2)})`;
          ctx.lineWidth = 2.2 * d;
          ctx.beginPath();
          ctx.arc(s.x, s.y, (6 + t * 70) * d, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      // a bright pulse runs down every outgoing wire, then the receiving neuron flashes
      for (const e of [...lvl.chem, ...lvl.gap]) {
        const fromFired = ids.has(e.a), toFired = ids.has(e.b);
        if (!fromFired && !(toFired && lvl.gap.includes(e))) continue;
        const sa = byId.get(fromFired ? e.a : e.b), sb = byId.get(fromFired ? e.b : e.a);
        if (!sa || !sb || !sa.inFocus || !sb.inFocus) continue;
        const [qx, qy] = bowPoint(sa, sb, e);
        const t = Math.min(1, f.age / 0.55);
        const pt = (u) => [(1 - u) * (1 - u) * sa.x + 2 * (1 - u) * u * qx + u * u * sb.x, (1 - u) * (1 - u) * sa.y + 2 * (1 - u) * u * qy + u * u * sb.y];
        // lit wire behind the pulse
        ctx.strokeStyle = `rgba(255,235,170,${0.55 * fade})`;
        ctx.lineWidth = 1.6 * d;
        ctx.beginPath();
        ctx.moveTo(sa.x, sa.y);
        for (let k = 1; k <= 8; k++) { const [x, y] = pt((k / 8) * t); ctx.lineTo(x, y); }
        ctx.stroke();
        if (t < 1) { const [x, y] = pt(t); ctx.fillStyle = 'rgba(255,250,220,0.95)'; ctx.beginPath(); ctx.arc(x, y, 3 * d, 0, Math.PI * 2); ctx.fill(); }
        else if (f.age < 1.1) { // the receiving neuron flashes as the pulse arrives
          ctx.strokeStyle = `rgba(255,235,170,${0.7 * (1 - (f.age - 0.55) / 0.55)})`;
          ctx.lineWidth = 1.6 * d;
          ctx.beginPath();
          ctx.arc(sb.x, sb.y, (5 + (f.age - 0.55) * 24) * d, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Text with a soft dark halo instead of a box, so labels read over anything behind the transparent panel. */
  #label(text, x, y, color, d) {
    const { ctx } = this;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.6 * d; // a dark outline stroke is far cheaper than shadowBlur, and keeps labels readable over the bright plate
    ctx.strokeStyle = 'rgba(0,0,0,0.88)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  /** Band names at the tail end of each row and a head/tail arrow along the bottom. */
  #drawAxes(W, H, d, sx, sy) {
    const { ctx } = this;
    ctx.font = `${10 * d}px ui-monospace, Consolas, monospace`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    const NAMES = ['SENSORY', 'INTER', 'MOTOR'];
    BANDS.forEach(([y0], i) => {
      const y = H / 2 + (y0 - this.center[1]) * sy - 7 * d;
      const x = W / 2 + (1 - this.center[0]) * sx;
      if (y > 4 * d && y < H - 4 * d) this.#label(NAMES[i], Math.min(W - 4 * d, x), y, 'rgba(255,225,185,0.45)', d);
    });
    ctx.textAlign = 'left';
    this.#label('\u2190 head', 6 * d, H - 8 * d, 'rgba(255,225,185,0.5)', d);
    ctx.textAlign = 'right';
    this.#label('tail \u2192', W - 6 * d, H - 8 * d, 'rgba(255,225,185,0.5)', d);
    ctx.textAlign = 'left';
  }

  /**
   * Labels chosen by context, most important first, each placed without overlapping the ones before it:
   * the hovered or focused neuron and its neighbours, neurons just fired, neurons that make the worm react
   * when fired, the most active neurons, the named circuit flags, and (when zoomed in) every visible node.
   */
  #drawFlags(proj, d, lvl, hoverId) {
    const { ctx } = this;
    ctx.font = `${11 * d}px ui-monospace, Consolas, monospace`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const W = this.canvas.width, H = this.canvas.height;
    const placed = [];
    const done = new Set();
    let n = 0;
    const nameOf = (s) => (s.it.members.length === 1 ? this.meta.names[s.it.members[0]] : `${this.meta.class[s.it.members[0]]} x${s.it.members.length}`);
    const place = (s, text, color, leader = true) => {
      if (done.has(s.it.id) || !s.inFocus || s.x < -20 * d || s.x > W + 20 * d || s.y < -20 * d || s.y > H + 20 * d) return false;
      const w = ctx.measureText(text).width + 8 * d;
      const side = n++ % 2 ? 1 : -1;
      // flags fan out away from the busy middle: sensory ones go up, motor ones down, inter alternate
      const away = s.type === 0 ? -1 : s.type === 2 ? 1 : n % 2 ? 1 : -1;
      const dx = leader ? side * (26 + (n % 3) * 14) * d : 8 * d + 4 * d, dy = leader ? away * (18 + (n % 4) * 9) * d : 0;
      // keep every label fully inside the canvas (shift it, rather than cut it off or drop it)
      const bx = Math.min(W - w - 2 * d, Math.max(2 * d, leader ? (side > 0 ? s.x + dx : s.x + dx - w) : s.x + dx));
      const by = Math.min(H - 16 * d, Math.max(2 * d, s.y + dy - 7 * d));
      const box = { x: bx, y: by, w, h: 14 * d };
      if (placed.some((p) => box.x < p.x + p.w && box.x + box.w > p.x && box.y < p.y + p.h && box.y + box.h > p.y)) return false;
      placed.push(box);
      done.add(s.it.id);
      if (leader) {
        ctx.strokeStyle = 'rgba(200,220,240,0.4)';
        ctx.lineWidth = d;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x < bx + w / 2 ? bx : bx + w, by + 7 * d);
        ctx.stroke();
      }
      this.#label(text, bx + 4 * d, by + 7.5 * d, color, d);
      return true;
    };
    const byId = new Map(proj.map((s) => [s.it.id, s]));
    const WHITE = 'rgba(235,242,255,0.98)', FLAG = 'rgba(214,230,250,0.95)';
    const withReaction = (s, text) => {
      const r = this.reactive() && this.reactionOf(s.it.members);
      return r ? [`${text}: ${r.verb}`, `rgb(${r.color})`] : [text, WHITE];
    };
    // 1. the hovered / focused neuron and its strongest partners
    if (hoverId >= 0 && byId.has(hoverId)) {
      const s = byId.get(hoverId);
      const [t, c] = withReaction(s, nameOf(s));
      place(s, t, c);
      const partners = [...lvl.chem, ...lvl.gap].filter((e) => e.a === hoverId || e.b === hoverId).sort((p, q) => q.w - p.w).slice(0, 8);
      for (const e of partners) { const o = byId.get(e.a === hoverId ? e.b : e.a); if (o) place(o, nameOf(o), 'rgba(200,220,240,0.9)'); }
    }
    // 2. neurons just fired from the viewer
    for (const f of this.fires) for (const m of f.members) { const s = byId.get(lvl.nodeOf[m]); if (s) { const [t, c] = withReaction(s, nameOf(s)); place(s, t, c); } }
    // 3. neurons that make the worm react when fired
    if (this.reactive()) {
      proj.filter((s) => this.reactionOf(s.it.members)).sort((p, q) => this.reactionOf(q.it.members).strength - this.reactionOf(p.it.members).strength).slice(0, 16)
        .forEach((s) => { const r = this.reactionOf(s.it.members); place(s, `${nameOf(s)}: ${r.verb}`, `rgb(${r.color})`); });
    }
    // 4. the most active neurons right now
    proj.filter((s) => s.glow > 0.55).sort((p, q) => q.glow - p.glow).slice(0, 6).forEach((s) => place(s, nameOf(s), WHITE));
    // 5. the named circuit flags
    for (const f of FLAGS) {
      const s = proj.find((p) => p.inFocus && p.it.members.some((m) => this.meta.class[m] === f.cls));
      if (s) place(s, f.text, FLAG);
    }
    // 6. zoomed in: name everything that is visible
    if (this.zoom >= 3) {
      let k = 0;
      for (const s of [...proj].sort((p, q) => q.glow - p.glow)) { if (k >= 90) break; if (place(s, nameOf(s), 'rgba(200,215,235,0.85)', false)) k++; }
    }
  }

  reactive() {
    return this.opts.reactive && !!this.react;
  }

  /** Magnifying glass: the area under the pointer enlarged, with the neuron's name and neighbours. */
  #drawMagnifier(h, d) {
    const { ctx, canvas } = this;
    const R = 62 * d, Z = 2.4;
    const cx = Math.min(canvas.width - R, Math.max(R, h.x * d)), cy = Math.min(canvas.height - R, Math.max(R, h.y * d - 78 * d));
    const sw = (2 * R) / Z;
    // copy the enlarged patch aside first, so the lens can be cleared (the panel is transparent: no backing)
    let patch = canvas;
    let sxp = h.x * d - sw / 2, syp = h.y * d - sw / 2, spw = sw;
    if (typeof document !== 'undefined') {
      this.scratch ||= document.createElement('canvas');
      this.scratch.width = this.scratch.height = Math.ceil(2 * R);
      this.scratch.getContext('2d').drawImage(canvas, sxp, syp, sw, sw, 0, 0, 2 * R, 2 * R);
      patch = this.scratch;
      sxp = 0; syp = 0; spw = 2 * R;
    }
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    ctx.clearRect(cx - R, cy - R, 2 * R, 2 * R);
    ctx.drawImage(patch, sxp, syp, spw, spw, cx - R, cy - R, 2 * R, 2 * R);
    ctx.restore();
    ctx.strokeStyle = 'rgba(200,225,255,0.7)';
    ctx.lineWidth = 1.5 * d;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();
    const name = h.members.length === 1 ? this.meta.names[h.members[0]] : `${this.meta.class[h.members[0]]} x${h.members.length}`;
    const lvl = this.level;
    const nb = [...lvl.chem, ...lvl.gap]
      .filter((e) => e.a === h.id || e.b === h.id)
      .sort((p, q) => q.w - p.w)
      .slice(0, 4)
      .map((e) => lvl.nodes[e.a === h.id ? e.b : e.a].name);
    ctx.font = `${11 * d}px ui-monospace, Consolas, monospace`;
    const text = nb.length ? `${name}  <->  ${nb.join(', ')}` : name;
    const w = ctx.measureText(text).width + 10 * d;
    const tx = Math.min(canvas.width - w, Math.max(0, cx - w / 2));
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    this.#label(text, tx + 5 * d, cy + R + 12 * d, 'rgba(230,240,255,0.98)', d);
  }
}
