import test from 'node:test';
import assert from 'node:assert/strict';
import { pickSteps } from '../layout.js';

test('catch_up_is_bounded', () => {
  // a backgrounded tab returns after 10 s: must not try to simulate 10 s worth of steps
  const n = pickSteps(10_000, 1, 0.1, 12, 200_000);
  assert.ok(n <= Math.floor(0.012 * 200_000), `got ${n}`);
  assert.ok(n > 0);
});

test('normal_frame_matches_realtime', () => {
  const n = pickSteps(16.7, 1, 0.1, 12, 1e6);
  assert.ok(Math.abs(n - 167) <= 1, `got ${n}`);
});

test('timescale_multiplies_steps', () => {
  const n = pickSteps(16.7, 5, 0.1, 12, 1e7);
  assert.ok(Math.abs(n - 835) <= 2, `got ${n}`);
});

test('zero_or_negative_wall_gap_is_safe', () => {
  assert.equal(pickSteps(0, 1, 0.1, 12, 1e6), 0);
  assert.equal(pickSteps(-5, 1, 0.1, 12, 1e6), 0);
  assert.equal(pickSteps(NaN, 1, 0.1, 12, 1e6), 0);
});
