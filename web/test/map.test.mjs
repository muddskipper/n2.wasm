import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  activityGlow,
  glowFromVoltage, rotationMatrix, project, mergeByClass, PATHWAYS, topEdges, nodeRadius,
} from '../map.js';

const meta = JSON.parse(readFileSync(new URL('../../core/data/meta.json', import.meta.url), 'utf8'));

test('glowFromVoltage is clamped, monotonic, 0.5 at the midpoint', () => {
  assert.equal(glowFromVoltage(-70, -60, 0), 0);
  assert.equal(glowFromVoltage(-60, -60, 0), 0);
  assert.equal(glowFromVoltage(5, -60, 0), 1);
  assert.ok(Math.abs(glowFromVoltage(-30, -60, 0) - 0.5) < 1e-9);
  let prev = -1;
  for (let v = -60; v <= 0; v += 5) {
    const g = glowFromVoltage(v, -60, 0);
    assert.ok(g >= prev);
    prev = g;
  }
});

test('glowFromVoltage treats NaN as silent (a bad voltage must not poison the canvas gradient)', () => {
  assert.equal(glowFromVoltage(NaN, -60, 0), 0);
  assert.equal(glowFromVoltage(Infinity, -60, 0), 1);
  assert.equal(glowFromVoltage(-Infinity, -60, 0), 0);
});

test('meta carries 3D soma positions inside the unit box', () => {
  assert.equal(meta.pos3.length, 302);
  for (const p of meta.pos3) {
    assert.equal(p.length, 3);
    p.forEach((c) => assert.ok(c >= -1 && c <= 1));
  }
});

test('mergeByClass partitions the neurons into fewer than 150 nodes', () => {
  const { nodes, nodeOf } = mergeByClass(meta);
  assert.ok(nodes.length < 150 && nodes.length > 60, `${nodes.length} nodes`);
  const seen = new Array(302).fill(0);
  nodes.forEach((n) => n.members.forEach((m) => seen[m]++));
  assert.ok(seen.every((c) => c === 1));
  const i = (n) => meta.names.indexOf(n);
  assert.equal(nodeOf[i('AVAL')], nodeOf[i('AVAR')]);
  assert.notEqual(nodeOf[i('AVAL')], nodeOf[i('AVBL')]);
});

test('every pathway token matches a neuron class', () => {
  const classes = new Set(meta.class);
  for (const [name, toks] of Object.entries(PATHWAYS)) {
    assert.ok(toks.length > 0, name);
    for (const t of toks) assert.ok(classes.has(t), `${name}: ${t} matches no class`);
  }
});

test('topEdges returns the strongest edges, optionally filtered', () => {
  const e = topEdges(meta, 50);
  assert.equal(e.length, 50);
  for (let k = 1; k < e.length; k++) assert.ok(e[k - 1][2] >= e[k][2]);
  e.forEach(([a, b]) => assert.ok(a >= 0 && a < 302 && b >= 0 && b < 302));
  const set = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  const f = topEdges(meta, 50, set);
  assert.ok(f.length > 0);
  f.forEach(([a, b]) => assert.ok(set.has(a) && set.has(b)));
});

test('nodeRadius scales with its factor and never reaches zero', () => {
  assert.ok(nodeRadius(2, 1) > nodeRadius(1, 1));
  assert.ok(nodeRadius(0.01, 1) >= 1);
});

// --- ConnectomeMap with a recording fake canvas (no DOM needed) ---
import { ConnectomeMap } from '../map.js';

function fakeCanvas(w = 400, h = 300) {
  const calls = [];
  const ctx = new Proxy({ calls }, {
    get(t, k) {
      if (k === 'calls') return calls;
      if (k === 'createRadialGradient') return () => ({ addColorStop() {} });
      if (k === 'measureText') return () => ({ width: 40 });
      if (typeof k === 'string' && k in t) return t[k];
      return (...a) => { calls.push([k, ...a]); };
    },
    set(t, k, v) { t[k] = v; if (k === 'strokeStyle') calls.push(['strokeStyle', v]); return true; },
  });
  return { width: w, height: h, getContext: () => ctx, addEventListener() {}, calls };
}

test('hit returns -1 in empty space and the neuron at its own centre', () => {
  const c = fakeCanvas();
  const map = new ConnectomeMap(c, meta);
  map.resize(400, 300, 1);
  map.draw(new Float32Array(302).fill(-60));
  assert.equal(map.hit(-50, -50), -1);
  const probe = map.last[map.last.length - 1]; // nearest neuron
  assert.equal(map.hit(probe.x, probe.y), probe.index);
  assert.ok(map.labelAt(probe.x, probe.y).length > 1);
});

test('merged mode hit returns every member of the class', () => {
  const c = fakeCanvas();
  const map = new ConnectomeMap(c, meta);
  map.resize(400, 300, 1);
  map.setMode('merged');
  map.draw(new Float32Array(302).fill(-60));
  const a = map.last.find((s) => s.members.length === 2);
  assert.ok(a, 'a left/right pair exists');
  const got = map.hitMembers(a.x, a.y);
  assert.ok(got.length >= 2 && got.includes(a.members[0]));
  assert.match(map.labelAt(a.x, a.y), /\(\d+\)/);
});

test('ablated neurons get a red ring and focus dims the rest', () => {
  const c = fakeCanvas();
  const map = new ConnectomeMap(c, meta);
  map.resize(400, 300, 1);
  map.draw(new Float32Array(302).fill(-60));
  assert.ok(!c.calls.some((x) => x[0] === 'strokeStyle' && String(x[1]).startsWith('rgba(255,90,70')));
  map.ablated.add(meta.names.indexOf('AVAL'));
  map.draw(new Float32Array(302).fill(-60));
  assert.ok(c.calls.some((x) => x[0] === 'strokeStyle' && String(x[1]).startsWith('rgba(255,90,70')));
  map.setFocus('nonsense');
  assert.equal(map.focus, null);
  map.setFocus('touch');
  assert.equal(map.focus, 'touch');
});

test('drawing is allocation-light and finite for hostile voltages', () => {
  const c = fakeCanvas();
  const map = new ConnectomeMap(c, meta);
  map.resize(400, 300, 2);
  const v = new Float32Array(302);
  v.fill(1e9); v[3] = -1e9; v[4] = NaN;
  map.draw(v);
  assert.ok(map.last.every((s) => Number.isFinite(s.x) && Number.isFinite(s.y)));
});

test('activityGlow shows change from baseline, with a dim level term', () => {
  assert.equal(activityGlow(-60, -60), 0, 'silent at rest');
  assert.ok(Math.abs(activityGlow(-24, -24) - 0.2 * glowFromVoltage(-24, -60, -10)) < 1e-9, 'steady depolarised neuron is dim, not white');
  assert.equal(activityGlow(-24 + 15, -24), 1);
  assert.ok(activityGlow(-20, -24) > activityGlow(-24, -24));
  assert.equal(activityGlow(NaN, -24), 0);
  assert.equal(activityGlow(-24, NaN), 0);
  let prev = -1;
  for (let v = -40; v <= 0; v += 2) {
    const g = activityGlow(v, -30);
    assert.ok(g >= prev && g >= 0 && g <= 1);
    prev = g;
  }
});

test('the map tracks a per-neuron baseline so a steady neuron fades and a pulse flashes', () => {
  const c = fakeCanvas();
  const map = new ConnectomeMap(c, meta);
  map.resize(400, 300, 1);
  const steady = new Float32Array(302).fill(-25);
  for (let i = 0; i < 200; i++) map.draw(steady, 0.05);
  const i0 = 10;
  assert.ok(Math.abs(map.base[i0] - -25) < 0.5, `baseline settles to the steady voltage, got ${map.base[i0]}`);
  const pulse = steady.slice();
  pulse[i0] = -5;
  map.draw(pulse, 0.05);
  assert.ok(map.glow[i0] > 0.9, `a 20 mV pulse should flash, glow ${map.glow[i0]}`);
  assert.ok(map.glow[i0 + 1] < 0.3, `a steady neighbour stays dim, glow ${map.glow[i0 + 1]}`);
});

import { clusterByDistance, FLAGS, edgeStyle } from '../map.js';

test('clusterByDistance: radius 0 keeps every neuron; larger radius merges more, monotonically', () => {
  const none = clusterByDistance(meta, 0);
  assert.equal(none.nodes.length, 302);
  let prev = 302;
  for (const r of [0.02, 0.05, 0.1, 0.2, 0.4]) {
    const c = clusterByDistance(meta, r);
    assert.ok(c.nodes.length <= prev, `r=${r}: ${c.nodes.length} > ${prev}`);
    prev = c.nodes.length;
  }
  assert.ok(prev < 100, `r=0.4 should simplify a lot, got ${prev}`);
});

test('clusterByDistance partitions all neurons, averages positions, and never mixes neuron types', () => {
  const c = clusterByDistance(meta, 0.12);
  const seen = new Array(302).fill(0);
  c.nodes.forEach((n) => {
    n.members.forEach((m) => { seen[m]++; assert.equal(meta.type[m], meta.type[n.members[0]]); });
    for (let k = 0; k < 3; k++) {
      const mean = n.members.reduce((s, m) => s + meta.pos3[m][k], 0) / n.members.length;
      assert.ok(Math.abs(n.pos[k] - mean) < 1e-9);
    }
  });
  assert.ok(seen.every((x) => x === 1));
  c.nodes.forEach((n, i) => n.members.forEach((m) => assert.equal(c.nodeOf[m], i)));
});

test('class mode (radius = Infinity) merges left/right pairs', () => {
  const c = clusterByDistance(meta, Infinity);
  assert.ok(c.nodes.length < 150);
  const i = (n) => meta.names.indexOf(n);
  assert.equal(c.nodeOf[i('AVAL')], c.nodeOf[i('AVAR')]);
});

test('every flag names a real neuron class and has text', () => {
  const classes = new Set(meta.class);
  assert.ok(FLAGS.length >= 10);
  for (const f of FLAGS) {
    assert.ok(classes.has(f.cls), `${f.cls} is not a class`);
    assert.ok(f.text.length > 3);
  }
});

test('edgeStyle distinguishes chemical excitatory, chemical inhibitory and gap junctions', () => {
  const a = edgeStyle('chem', 1), b = edgeStyle('chem', -1), g = edgeStyle('gap', 1);
  assert.notEqual(a.color, b.color);
  assert.notEqual(a.color, g.color);
  assert.ok(g.dash && g.dash.length > 0, 'gap junctions are dashed');
  assert.equal(a.arrow, 'arrow');
  assert.equal(b.arrow, 'bar');
  assert.equal(g.arrow, 'none');
});

import { flatLayout, BANDS, easeToward } from '../map.js';

test('flatLayout: every node lands in the unit square, inside its type band, head on the left', () => {
  for (const radius of [0, 0.03, Infinity]) {
    const c = clusterByDistance(meta, radius);
    const pos = flatLayout(c.nodes, meta);
    assert.equal(pos.length, c.nodes.length);
    pos.forEach((p, i) => {
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
      assert.ok(p.x >= 0 && p.x <= 1);
      const [y0, y1] = BANDS[meta.type[c.nodes[i].members[0]]];
      assert.ok(p.y >= y0 - 1e-9 && p.y <= y1 + 1e-9, `node ${i} outside its band`);
    });
  }
  const c = clusterByDistance(meta, 0);
  const pos = flatLayout(c.nodes, meta);
  const at = (n) => pos[c.nodeOf[meta.names.indexOf(n)]];
  assert.ok(at('AVAL').x < at('PVCL').x, 'head neuron left of tail neuron');
  assert.ok(at('ALML').y < at('AVAL').y && at('AVAL').y < at('DA5').y, 'sensory above inter above motor');
});

test('flatLayout: nodes are spread out (few overlaps) and the layout is deterministic', () => {
  const c = clusterByDistance(meta, 0);
  const a = flatLayout(c.nodes, meta), b = flatLayout(c.nodes, meta);
  assert.deepEqual(a, b);
  let close = 0;
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) {
    if (Math.hypot((a[i].x - a[j].x) / 0.0105, (a[i].y - a[j].y) / 0.0125) < 0.6) close++;
  }
  assert.ok(close < 0.02 * a.length, `${close} overlapping pairs`);
});

test('easeToward moves a fraction toward the target, never overshoots, and is frame-rate independent', () => {
  assert.equal(easeToward(0, 10, 0, 0.2), 0);
  const a = easeToward(0, 10, 0.1, 0.2);
  assert.ok(a > 0 && a < 10);
  const twoHalf = easeToward(easeToward(0, 10, 0.05, 0.2), 10, 0.05, 0.2);
  assert.ok(Math.abs(twoHalf - a) < 1e-9);
  assert.ok(easeToward(0, 10, 100, 0.2) <= 10);
});

test('rotationMatrix is orthonormal and project puts the origin at the centre, nearer points larger', () => {
  const I = rotationMatrix(0, 0);
  [1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((v, i) => assert.ok(Math.abs(I[i] - v) < 1e-12));
  for (const [a, b] of [[0.7, -0.3], [2.5, 1.1]]) {
    const R = rotationMatrix(a, b);
    const row = (i) => [R[3 * i], R[3 * i + 1], R[3 * i + 2]];
    const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    for (let i = 0; i < 3; i++) {
      assert.ok(Math.abs(dot(row(i), row(i)) - 1) < 1e-9);
      for (let j = i + 1; j < 3; j++) assert.ok(Math.abs(dot(row(i), row(j))) < 1e-9);
    }
  }
  const o = project([0, 0, 0], I, 100, 2.5);
  assert.ok(Math.abs(o.x) < 1e-9 && Math.abs(o.y) < 1e-9);
  assert.ok(project([0, 0, -0.5], I, 100, 2.5).scale > project([0, 0, 0.5], I, 100, 2.5).scale);
});

test('3D graph view settles into a bounded cloud, with every node visible and finite, and survives rotation + dragging', () => {
  const c = fakeCanvas(700, 600);
  const map = new ConnectomeMap(c, meta);
  map.resize(700, 600, 1);
  map.setLayout('graph');
  const v = new Float32Array(302).fill(-30);
  for (let i = 0; i < 400; i++) map.draw(v, 1 / 30);
  const P = map.level.g.pos;
  assert.ok(P.every((p) => Number.isFinite(p.x + p.y + p.z) && Math.hypot(p.x, p.y, p.z) < 0.9), 'cloud stays bounded');
  const zs = P.map((p) => p.z);
  assert.ok(Math.max(...zs) - Math.min(...zs) > 0.3, 'the cloud has real depth');
  map.yaw += 1.2; map.pitch = 0.6;
  map.draw(v, 1 / 30);
  assert.equal(map.last.length, map.level.nodes.length);
  assert.ok(map.last.every((s) => Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z)));
  assert.ok(map.last.some((s) => s.z < -0.1) && map.last.some((s) => s.z > 0.1), 'nodes at different depths');
});

import { clusterClasses } from '../map.js';

test('class merging still responds to the node slider: radius 0 is plain classes, larger radii merge further, never across types', () => {
  const base = clusterClasses(meta, 0);
  assert.equal(base.nodes.length, mergeByClass(meta).nodes.length);
  let prev = base.nodes.length;
  for (const r of [0.02, 0.05, 0.1, 0.3]) {
    const c = clusterClasses(meta, r);
    assert.ok(c.nodes.length <= prev, `radius ${r}: ${c.nodes.length} > ${prev}`);
    prev = c.nodes.length;
    const seen = new Array(meta.names.length).fill(0);
    c.nodes.forEach((n) => { n.members.forEach((m) => seen[m]++); assert.equal(new Set(n.members.map((m) => meta.type[m])).size, 1); });
    assert.ok(seen.every((x) => x === 1));
  }
  assert.ok(prev < base.nodes.length / 2, `slider barely merges classes (${prev} of ${base.nodes.length})`);
  const map = new ConnectomeMap(fakeCanvas(), meta);
  map.setByClass(true);
  const counts = [0, 0.02, 0.1].map((r) => { map.setSimplify(r); return map.level.nodes.length; });
  assert.ok(counts[0] > counts[1] && counts[1] > counts[2], counts.join(','));
});

test('resetView puts the camera fully back: focus, zoom, pan and 3D rotation', () => {
  const map = new ConnectomeMap(fakeCanvas(), meta);
  map.resize(400, 300, 1);
  map.setLayout('graph');
  map.draw(new Float32Array(302).fill(-60));
  map.focusMember = 5; map.zoomTarget = 6; map.zoom = 4; map.center = [0.2, 0.9]; map.centerTarget = [0.1, 0.8];
  map.center3 = [0.3, -0.2, 0.1]; map.yaw = 2; map.pitch = -1;
  map.resetView();
  assert.equal(map.focusMember, -1);
  assert.deepEqual([map.zoom, map.zoomTarget], [1, 1]);
  assert.deepEqual([map.center, map.centerTarget, map.center3], [[0.5, 0.5], [0.5, 0.5], [0, 0, 0]]);
  assert.deepEqual([map.yaw, map.pitch], [-0.5, 0.3]);
});

test('graph forces behave like Obsidian: more repel spreads the cloud, longer links spread it, a stronger centre force pulls it in', () => {
  const settle = (force, value) => {
    const map = new ConnectomeMap(fakeCanvas(700, 600), meta);
    map.resize(700, 600, 1);
    map.setLayout('graph');
    if (force) map.setForce(force, value);
    const v = new Float32Array(302).fill(-30);
    for (let i = 0; i < 300; i++) map.draw(v, 1 / 30);
    const P = map.level.g.pos;
    return P.reduce((s, p) => s + Math.hypot(p.x, p.y, p.z), 0) / P.length;
  };
  const base = settle();
  assert.ok(settle('repel', 3) > base * 1.1, 'repel 3x should spread the cloud');
  assert.ok(settle('repel', 0.2) < base * 0.9, 'repel 0.2x should tighten it');
  assert.ok(settle('dist', 2.5) > base * 1.05, 'longer links should spread it');
  assert.ok(settle('center', 3) < base, 'a stronger centre force should pull it in');
});

test('reactions: nodes report what firing them does, and a missing survey is harmless', () => {
  const map = new ConnectomeMap(fakeCanvas(), meta);
  assert.equal(map.reactionOf([0]), null);
  const survey = JSON.parse(readFileSync(new URL('../../core/data/reactions.json', import.meta.url), 'utf8'));
  assert.equal(Object.keys(survey).length, 302);
  // the shipped survey may legitimately flag nobody (a robust network), so test the viewer logic with a
  // synthetic one that has the same shape: {name: [code, strength]}
  const synthetic = Object.fromEntries(Object.keys(survey).map((n) => [n, n === 'AVAL' ? [1, 1] : [0, 0]]));
  map.setReactions(synthetic);
  const hit = meta.names.indexOf('AVAL');
  assert.ok(hit >= 0);
  const r = map.reactionOf([hit]);
  assert.ok(r && r.verb && r.color && r.strength > 0);
  assert.equal(map.reactionOf([meta.names.indexOf('ADAL')]), null);
});

test('firing a neuron animates for under 2 s, lights it fully, and labels draw even in idle (realistic-view) mode', () => {
  const c = fakeCanvas(700, 600);
  const map = new ConnectomeMap(c, meta);
  map.resize(700, 600, 1);
  map.idle = true;
  const i = meta.names.indexOf('AVAL');
  const v = new Float32Array(302).fill(-60);
  map.draw(v, 1 / 30);
  assert.ok(c.calls.some((x) => x[0] === 'fillText'), 'labels are drawn while idle');
  map.fire([i]);
  map.draw(v, 1 / 30);
  assert.equal(map.glow[i], 1, 'the fired neuron blazes');
  assert.ok(c.calls.filter((x) => x[0] === 'arc').length > 302, 'ripples drawn');
  for (let k = 0; k < 80; k++) map.draw(v, 1 / 30);
  assert.equal(map.fires.length, 0, 'the animation ends');
});

test('zoomed in, nearly every visible node gets a name label (but only at high zoom)', () => {
  const run = (zoom) => {
    const c = fakeCanvas(900, 700);
    const map = new ConnectomeMap(c, meta);
    map.resize(900, 700, 1);
    map.zoom = map.zoomTarget = zoom;
    map.center = map.centerTarget = [0.15, 0.2]; // a busy corner of the diagram
    map.draw(new Float32Array(302).fill(-30), 1 / 30);
    const visible = map.last.filter((s) => s.x > 0 && s.x < 900 && s.y > 0 && s.y < 700).length;
    return { visible, labels: c.calls.filter((x) => x[0] === 'fillText').length };
  };
  const hi = run(4), lo = run(1);
  assert.ok(hi.visible > 8, `${hi.visible} nodes in view`);
  assert.ok(hi.labels >= 0.6 * hi.visible, `${hi.labels} labels for ${hi.visible} visible nodes`);
  assert.ok(lo.labels < 0.5 * lo.visible, `zoomed out should not label everything: ${lo.labels} of ${lo.visible}`);
});
