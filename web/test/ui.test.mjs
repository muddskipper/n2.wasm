import test from 'node:test';
import assert from 'node:assert/strict';
import { screenToWorld, formatHud, shouldRun } from '../layout.js';

test('screenToWorld maps the canvas centre to the camera and scales by viewScale', () => {
  const cam = { x: 3, y: -2 };
  const c = screenToWorld(300, 200, cam, 100, 600, 400);
  assert.deepEqual(c, { x: 3, y: -2 });
  const r = screenToWorld(400, 200, cam, 100, 600, 400);
  assert.ok(Math.abs(r.x - 4) < 1e-9 && Math.abs(r.y + 2) < 1e-9);
  const d = screenToWorld(300, 300, cam, 50, 600, 400);
  assert.ok(Math.abs(d.x - 3) < 1e-9 && Math.abs(d.y - 0) < 1e-9);
});

test('formatHud reports steps/s and the sim-to-wall ratio', () => {
  assert.deepEqual(formatHud(2_000_000, 10, 20), { stepsPerSec: '200,000', timescale: '2.0x' });
  assert.deepEqual(formatHud(0, 0, 0), { stepsPerSec: '0', timescale: '0.0x' });
});

test('the simulation runs only when visible and not paused', () => {
  assert.equal(shouldRun({ userPaused: false, tabHidden: false, onScreen: true }), true);
  assert.equal(shouldRun({ userPaused: true, tabHidden: false, onScreen: true }), false);
  assert.equal(shouldRun({ userPaused: false, tabHidden: true, onScreen: true }), false);
  assert.equal(shouldRun({ userPaused: false, tabHidden: false, onScreen: false }), false);
});
