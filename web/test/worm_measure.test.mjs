import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measure, parseMidline } from '../../tools/worm_measure.mjs';

// a worm sliding along a fixed sine track: known frequency, wavelength, speed and width, in pixels
function slider({ hz = 0.4, wl = 0.6, amp = 0.06, seconds = 30, fps = 25, px = 200, dir = 1 }) {
  const k = (2 * Math.PI) / wl, path = (u) => [u, amp * Math.sin(k * u)], rows = [];
  // arc length per wavelength, to slide at the right speed and lay out one body length
  let arc = 0; for (let i = 0; i < 1000; i++) { const [a, b] = path((i / 1000) * wl), [c, d] = path(((i + 1) / 1000) * wl); arc += Math.hypot(c - a, d - b); }
  for (let f = 0; f < seconds * fps; f++) {
    let u = (dir * hz * wl * f) / fps; const x = [], y = [], h = 0.0005; let s = 0;
    for (let n = 0; n < 30; n++) { while (s < n / 29) { const [a, b] = path(u), [c, d] = path(u - h); s += Math.hypot(c - a, d - b); u -= h; } const [a, b] = path(u); x.push(a * px); y.push(b * px); }
    rows.push({ t: f / fps, x, y });
  }
  return { rows, speed: hz * arc, along: wl / arc };
}

test('a known sine worm gives back its speed, frequency, wavelength and width, whatever the length unit', () => {
  const { rows, speed, along } = slider({}), m = measure(rows).summary;
  assert.ok(Math.abs(m.bodyLengthInput - 200) < 2);
  assert.ok(Math.abs(m.speed.median - speed) < 0.03 * speed, `speed ${m.speed.median} vs ${speed}`);
  assert.ok(Math.abs(m.bendHz - 0.4) <= 0.025, `Hz ${m.bendHz}`);
  assert.ok(Math.abs(m.wavelength - 0.6 / along) < 0.05, `wavelength along the body ${m.wavelength} vs ${0.6 / along}`);
  assert.ok(Math.abs(m.amplitudePeakToPeak - 0.12) < 0.02, `width ${m.amplitudePeakToPeak}`);
  assert.ok(m.surge < 0.15, `a steady slide has no surge: ${m.surge}`);
  assert.equal(m.reversal.count, 0);
});

test('sliding backward is a reversal, a long gap splits the recording and a one-frame gap does not, and CSV with blanks is read', () => {
  const back = measure(slider({ dir: -1, seconds: 12 }).rows).summary;
  assert.ok(back.speed.median < 0 && back.reversal.count === 1 && back.run.count === 0 && back.waveTowardTail === 0);
  const { rows } = slider({ seconds: 12 }), csv = rows.map((r, i) => ((i >= 150 && i < 165) || i === 50 ? [r.t, ...r.x.map(() => ''), ...r.y.map(() => 'NaN')] : [r.t, ...r.x, ...r.y]).join()).join('\n');
  const s = measure(parseMidline('# made up\n' + csv)).summary;
  assert.equal(s.stretches, 2);
  assert.ok(s.seconds > 11);
});
