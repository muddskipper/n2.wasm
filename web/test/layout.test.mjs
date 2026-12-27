import test from 'node:test';
import assert from 'node:assert/strict';
import { axialSpeed, describeMotion, followCamera, fitCanvas, trackWorm } from '../layout.js';

test('camera_never_loses_worm', () => {
  let cam = { x: 0, y: 0 };
  let worm = { x: 0, y: 0 };
  const dt = 1 / 60;
  for (let i = 0; i < 600 * 60; i++) {
    worm = { x: worm.x + 0.3 * dt, y: worm.y };
    cam = followCamera(cam, worm, dt, 4);
  }
  assert.ok(Math.hypot(cam.x - worm.x, cam.y - worm.y) < 0.5);
});

test('camera_snaps_when_far', () => {
  let cam = { x: 0, y: 0 };
  const target = { x: 100, y: -60 };
  for (let i = 0; i < 5 * 60; i++) cam = followCamera(cam, target, 1 / 60, 4);
  assert.ok(Math.hypot(cam.x - target.x, cam.y - target.y) < 1);
});

test('fit_canvas_integer_and_clamped', () => {
  const r = fitCanvas(801.5, 450.2, 3);
  assert.ok(Number.isInteger(r.w) && Number.isInteger(r.h));
  assert.ok(r.w <= 1604 && r.h <= 901, JSON.stringify(r));
  assert.deepEqual(fitCanvas(0, 0, 1), { w: 1, h: 1 });
  assert.deepEqual(fitCanvas(-5, NaN, 1), { w: 1, h: 1 });
  assert.ok(fitCanvas(100, 100, 0.5).w >= 100, 'dpr below 1 is treated as 1');
});

import { niceScaleBar, clampZoom, stereoShift } from '../layout.js';

test('niceScaleBar picks a 1-2-5 length near the target width and labels it', () => {
  // 1 body length = 1 mm; 400 px per mm, target ~120 px => 0.2 mm (80 px) or 0.5 mm (200 px); 0.2 is nearer
  const a = niceScaleBar(400, 120);
  assert.equal(a.label, '200 µm');
  assert.ok(Math.abs(a.px - 80) < 1e-9);
  const b = niceScaleBar(100, 120);
  assert.equal(b.label, '1 mm');
  const c = niceScaleBar(4000, 120);
  assert.equal(c.label, '20 µm');
  for (const ppm of [30, 77, 250, 1234, 9000]) {
    const r = niceScaleBar(ppm, 120);
    assert.ok(r.px > 40 && r.px < 300, `${ppm}: ${r.px}`);
  }
  assert.deepEqual(niceScaleBar(0, 120), { mm: 0, px: 0, label: '' });
});

test('clampZoom keeps the zoom in range and tolerates junk', () => {
  assert.equal(clampZoom(1), 1);
  assert.equal(clampZoom(100), 8);
  assert.equal(clampZoom(0.01), 0.5);
  assert.equal(clampZoom(NaN), 1);
});

test('stereoShift: raised things shift opposite ways per eye, the plate plane does not shift', () => {
  assert.equal(stereoShift(0, 0), 0);
  assert.equal(stereoShift(0, 0.04), -stereoShift(1, 0.04));
  assert.ok(Math.abs(stereoShift(1, 0.04)) > 0);
  assert.ok(Math.abs(stereoShift(1, 0.08)) > Math.abs(stereoShift(1, 0.04)));
});
test('axial speed is positive toward the head, and the motion is described in words', () => {
  assert.ok(Math.abs(axialSpeed({ x: 0, y: 0 }, { x: 0.1, y: 0 }, { x: 0.6, y: 0 }, 0.5) - 0.2) < 1e-9);
  assert.ok(axialSpeed({ x: 0, y: 0 }, { x: -0.1, y: 0 }, { x: 0.4, y: 0 }, 0.5) < 0);
  assert.equal(describeMotion(0.15, false), 'Crawling forward');
  assert.equal(describeMotion(-0.15, false), 'Backing up');
  assert.equal(describeMotion(0.001, false), 'Paused in place');
  assert.equal(describeMotion(0.05, true), 'Eating');
});

test('the camera stays on a crawling worm instead of trailing it, at any frame rate', () => {
  for (const fps of [15, 30, 60]) {
    let cam = { x: 0, y: 0 }, worst = 0;
    for (let k = 1; k <= 20 * fps; k++) {
      const t = k / fps, worm = { x: 0.2 * t, y: 0.01 * Math.sin(2 * Math.PI * 0.3 * t) };
      cam = trackWorm(cam, worm, 1 / fps); if (t > 5) worst = Math.max(worst, Math.hypot(cam.x - worm.x, cam.y - worm.y));
    }
    assert.ok(worst < 0.012, `${fps} fps: ${worst} body lengths off`);
  }
});
