import test from 'node:test';
import assert from 'node:assert/strict';
import { wormHalfWidth, centerline, stripVertices, STRIP_STRIDE } from '../render/geometry.js';

function straightBody(len = 1, cx = 0, cy = 0) {
  const b = new Float32Array(48);
  for (let i = 0; i < 24; i++) {
    b[i] = cx + len / 2 - (len * i) / 23; // head at +x, tail at -x
    b[24 + i] = cy;
  }
  return b;
}

test('worm width profile is closed at both ends, positive inside, and bounded', () => {
  assert.equal(wormHalfWidth(0), 0);
  assert.equal(wormHalfWidth(1), 0);
  let max = 0;
  for (let u = 0.001; u < 0.999; u += 0.001) {
    const h = wormHalfWidth(u);
    assert.ok(h > 0 && h <= 0.06, `h(${u}) = ${h}`);
    max = Math.max(max, h);
  }
  assert.ok(max > 0.03 && max < 0.05, `max half width ${max} BL (a real worm is ~0.04 BL)`);
});

test('worm width profile is smooth', () => {
  let prev = wormHalfWidth(0.05);
  for (let u = 0.051; u < 0.95; u += 0.001) {
    const h = wormHalfWidth(u);
    assert.ok(Math.abs(h - prev) < 0.002, `jump at ${u}`);
    prev = h;
  }
});

test('centerline passes through every control point and has the right length', () => {
  const b = new Float32Array(48);
  for (let i = 0; i < 24; i++) {
    const a = i * 0.12;
    b[i] = 0.5 * Math.cos(a) - 0.5;
    b[24 + i] = 0.5 * Math.sin(a);
  }
  const sub = 4;
  const pts = centerline(b, sub);
  assert.equal(pts.length, (25 * sub + 1) * 2);
  for (let i = 0; i < 24; i++) {
    const o = (i + 1) * sub * 2; // one virtual tip point precedes the first segment midpoint
    assert.ok(Math.abs(pts[o] - b[i]) < 1e-6 && Math.abs(pts[o + 1] - b[24 + i]) < 1e-6);
  }
  let poly = 0, smooth = 0;
  for (let i = 1; i < 24; i++) poly += Math.hypot(b[i] - b[i - 1], b[24 + i] - b[24 + i - 1]);
  for (let i = 1; i < pts.length / 2; i++) smooth += Math.hypot(pts[2 * i] - pts[2 * i - 2], pts[2 * i + 1] - pts[2 * i - 1]);
  assert.ok(smooth >= poly - 1e-6 && smooth < poly * 1.1, `${smooth} vs ${poly}`); // includes the two half-segment tips
});

test('strip vertices are finite, symmetric about a straight body, and sized as documented', () => {
  const sub = 3;
  const W = 800, H = 600, scale = 300;
  const v = stripVertices(straightBody(), sub, scale, { x: 0, y: 0 }, W, H);
  const n = 25 * sub + 1;
  assert.equal(v.length, n * 2 * STRIP_STRIDE);
  assert.ok(v.every(Number.isFinite));
  // vertex pair at the middle sample: same clip x, mirrored clip y, v across = -1 and +1
  const mid = Math.floor(n / 2);
  const a = mid * 2 * STRIP_STRIDE, b = a + STRIP_STRIDE;
  assert.ok(Math.abs(v[a] - v[b]) < 1e-6);
  assert.ok(Math.abs(v[a + 1] + v[b + 1]) < 1e-6);
  assert.equal(v[a + 3], -1);
  assert.equal(v[b + 3], 1);
  assert.ok(v[a + 1] !== v[b + 1]);
});

test('degenerate bodies (all points equal) do not produce NaN', () => {
  const v = stripVertices(new Float32Array(48), 3, 300, { x: 0, y: 0 }, 800, 600);
  assert.ok(v.every(Number.isFinite));
});

test('the centreline reaches the true head and tail tips (half a segment beyond the end midpoints)', () => {
  const b = straightBody(23 / 24); // midpoints span 23/24, so the tips sit at +-0.5
  const pts = centerline(b, 4);
  const n = pts.length / 2;
  assert.ok(Math.abs(pts[0] - 0.5) < 1e-3 && Math.abs(pts[1]) < 1e-6, `head tip at ${pts[0]}`);
  assert.ok(Math.abs(pts[2 * n - 2] + 0.5) < 1e-3, `tail tip at ${pts[2 * n - 2]}`);
});

test('a bent neck stays bent through the head: the tip continues the curve, not the last chord', () => {
  const b = new Float32Array(48);
  for (let i = 0; i < 24; i++) { const a = i * 0.25; b[i] = Math.cos(a) * 0.4; b[24 + i] = Math.sin(a) * 0.4; } // arc, head at angle 0
  const pts = centerline(b, 4);
  const tipY = pts[1]; // virtual point before the head midpoint (angle 0): should lie on the arc side below y=0
  assert.ok(tipY < -0.005, `tip y ${tipY} should continue the arc below the head midpoint`);
});

import { headWiggle } from '../render/geometry.js';

test('headWiggle: bounded, strongest at the head, and gone by mid-body', () => {
  assert.equal(headWiggle(0, 0), 0);
  let peakHead = 0, peakMid = 0;
  for (let t = 0; t < 4; t += 0.01) {
    peakHead = Math.max(peakHead, Math.abs(headWiggle(0.02, t)));
    peakMid = Math.max(peakMid, Math.abs(headWiggle(0.5, t)));
    for (let u = 0; u <= 1; u += 0.1) assert.ok(Math.abs(headWiggle(u, t)) < 0.02, `bounded at u=${u}`);
  }
  assert.ok(peakHead > 0.006, `head moves visibly (${peakHead})`);
  assert.ok(peakMid < 1e-6, `mid-body does not wiggle (${peakMid})`);
});

test('stripVertices applies the wiggle sideways to the head only', () => {
  const b = straightBody();
  const a = stripVertices(b, 3, 300, { x: 0, y: 0 }, 800, 600, 0);
  const c = stripVertices(b, 3, 300, { x: 0, y: 0 }, 800, 600, 0.19);
  const n = a.length / (2 * STRIP_STRIDE);
  const yAt = (v, i) => v[i * 2 * STRIP_STRIDE + 5]; // world y of the first vertex of pair i
  assert.ok(Math.abs(yAt(a, 1) - yAt(c, 1)) > 0.002, 'head vertices move sideways');
  assert.ok(Math.abs(yAt(a, Math.floor(n / 2)) - yAt(c, Math.floor(n / 2))) < 1e-6, 'mid-body is unchanged');
});
