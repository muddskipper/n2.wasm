import test from 'node:test';
import assert from 'node:assert/strict';
import { RingBuffer, FrameStats, METRIC_INDEX, sliderToParam, formatMetric } from '../metrics.js';

test('RingBuffer keeps the newest n values in order', () => {
  const r = new RingBuffer(3);
  [1, 2, 3, 4, 5].forEach((v) => r.push(v));
  assert.deepEqual(r.toArray(), [3, 4, 5]);
  assert.equal(r.length, 3);
});

test('FrameStats reports avg, p99, max and fps', () => {
  const s = new FrameStats(200);
  for (let i = 0; i < 100; i++) s.push(16);
  s.push(100);
  assert.equal(s.maxMs(), 100);
  assert.ok(s.p99Ms() >= 16 && s.p99Ms() <= 100);
  const avg = (100 * 16 + 100) / 101;
  assert.ok(Math.abs(s.avgMs() - avg) < 1e-9);
  assert.ok(Math.abs(s.fps() - 1000 / avg) < 0.02 * (1000 / avg));
});

test('FrameStats is safe when empty', () => {
  const s = new FrameStats();
  assert.equal(s.fps(), 0);
  assert.equal(s.avgMs(), 0);
  assert.equal(s.p99Ms(), 0);
  assert.equal(s.maxMs(), 0);
});

test('metric layout matches the wasm contract', () => {
  assert.equal(METRIC_INDEX.gait_hz, 0);
  assert.equal(METRIC_INDEX.speed_bl_s, 1);
  assert.equal(METRIC_INDEX.motor_mean_v, 20);
  assert.equal(Object.keys(METRIC_INDEX).length, 21);
});

test('sliderToParam maps 0..1 to the documented range, monotonic', () => {
  assert.ok(Math.abs(sliderToParam('noise_sigma', 0) - 0.05) < 1e-6);
  assert.ok(Math.abs(sliderToParam('noise_sigma', 1) - 3) < 1e-6);
  let prev = -Infinity;
  for (let t = 0; t <= 1.0001; t += 0.1) {
    const v = sliderToParam('muscle_gain', Math.min(t, 1));
    assert.ok(v > prev);
    prev = v;
  }
  assert.throws(() => sliderToParam('nonsense', 0.5));
});

test('formatMetric formats with units', () => {
  assert.equal(formatMetric('gait_hz', 0.6123), '0.61 Hz');
  assert.equal(formatMetric('speed_bl_s', 0.2471), '0.247 BL/s');
  assert.equal(formatMetric('wavelength_bl', 0.6667), '0.67 BL');
  assert.equal(formatMetric('mean_v', -42.34), '-42.3 mV');
  assert.equal(formatMetric('reversal_count', 3), '3');
});
